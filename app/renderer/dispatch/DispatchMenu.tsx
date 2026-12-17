import { Fragment, useId, useRef, useState, type RefObject } from 'react';
import { useLocalization } from '../common/Localization';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { panelTypeIcons } from '../common/panel-type-icons';
import { useDocumentEvent } from '../common/document-events';
import { useDismissal } from '../common/popover';
import { useWindowEvent } from '../common/window-events';
import { listProjectPanels, type PanelView, type ProjectView, type Settings } from '../../shared/model';
import { dispatchableTypes, panelTypeDefinitions, type DispatchableType } from '../../shared/panel-types';
import {
  chooseCommandDispatchMethod,
  buildCommandInstruction,
  workflows,
  type WorkflowCommand,
} from '../../shared/settings/workflows';
import { DispatchMethod, dispatchMethodLabels, invertDispatchMethod } from '../../shared/dispatch-method';
import { canReceiveDispatch, type DispatchRequest, type DispatchPanel } from '../../shared/dispatch';
import { formatShortcut } from '../../shared/settings/shortcuts';
import type { IssueSummary } from '../../shared/forge/forge';
import type { DispatchRecordsHost } from './DispatchRecords';
import { toErrorMessage } from '../../shared/caught-error';
import { requireValue } from '../common/required';
import { checkDispatchAvailability, type DispatchAvailability } from '../../shared/dispatch-availability';
import './dispatch.css';

export interface DispatchHost extends DispatchRecordsHost {
  workflows: Settings['workflows'];
  openMenuShortcut: string;
  lastDispatchPanels: ReadonlyMap<string, DispatchPanel>;
  rememberLastDispatchPanel(commandKey: string, dispatchPanel: DispatchPanel): void;
  onDispatched(method: DispatchMethod): void;
}

const dispatchClass = 'dispatch';
export const hasDispatchButton = (scope: Element) => !!scope.querySelector(`.${dispatchClass}`);

interface MenuCommand {
  workflowId: string;
  command: WorkflowCommand;
}
export const buildCommandKey = ({ workflowId, command }: MenuCommand) => `${workflowId}/${command.id}`;
const buildDispatchPanelKey = (dispatchPanel: DispatchPanel) =>
  dispatchPanel.kind === 'new' ? `new ${dispatchPanel.panelType}` : `existing ${dispatchPanel.panelId}`;

const moveIndexWithin = (count: number, by: number) => (index: number) => Math.max(0, Math.min(count - 1, index + by));
const gap = 4,
  margin = 8;

function placeMenu(button: HTMLElement, menu: HTMLElement) {
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  const anchor = button.getBoundingClientRect();
  const below = anchor.bottom + gap;
  const top =
    below + menu.offsetHeight <= height - margin ? below : Math.max(margin, anchor.top - gap - menu.offsetHeight);
  const right = width - anchor.right;
  Object.assign(menu.style, { top: `${top}px`, right: `${right}px` });
  const dispatchPanels = menu.querySelector<HTMLElement>('.dispatch-panels'),
    command = menu.querySelector<HTMLElement>('[role=menuitem].expanded');
  if (!dispatchPanels || !command) return;
  const fitted = Math.min(command.offsetTop - gap, height - margin - top - dispatchPanels.offsetHeight);
  dispatchPanels.style.top = `${Math.max(margin - top, fitted)}px`;
  dispatchPanels.classList.toggle(
    'rightwards',
    width - right - menu.offsetWidth - gap - dispatchPanels.offsetWidth < margin,
  );
}

function watchProjectPanels(project: ProjectView) {
  let shown: ProjectView | undefined = project;
  let awaited: { panelId: string; locate(): void } | undefined;
  const stopOrLocateAwaitedPanel = () => {
    if (!shown) stop();
    else if (awaited && listProjectPanels(shown).some(panel => panel.id === awaited?.panelId)) {
      stop();
      awaited.locate();
    }
  };
  const stop = window.workbench.subscribe(event => {
    if (event.kind !== 'snapshot') return;
    shown = event.snapshot.projects.find(item => item.id === project.id);
    stopOrLocateAwaitedPanel();
  });
  return {
    locateOnceShown(panelId: string, locate: () => void) {
      awaited = { panelId, locate };
      stopOrLocateAwaitedPanel();
    },
    stop,
  };
}

type DispatchedIssue = Pick<IssueSummary, 'number' | 'title'>;

export function DispatchButton({
  project,
  issue,
  host,
  open,
  setOpen,
}: {
  issue: DispatchedIssue;
  project: ProjectView;
  host: DispatchHost;
  open: boolean;
  setOpen(open: boolean): void;
}) {
  const { t } = useLocalization();
  const button = useRef<HTMLButtonElement>(null);
  const openMenuLabel = formatShortcut(host.openMenuShortcut);
  return (
    <div className={dispatchClass} onClick={event => event.stopPropagation()}>
      <button
        ref={button}
        className="dispatch-button"
        aria-haspopup="menu"
        aria-expanded={open}
        data-hint={`${t('dispatchHint')} (${openMenuLabel})`}
        onClick={() => setOpen(!open)}
      >
        {t('dispatch')}
        <span aria-hidden="true"> ▾</span>
      </button>
      {open && (
        <DispatchMenu project={project} issue={issue} host={host} button={button} close={() => setOpen(false)} />
      )}
    </div>
  );
}

function DispatchMenu({
  project,
  issue,
  host,
  button,
  close,
}: {
  issue: DispatchedIssue;
  project: ProjectView;
  host: DispatchHost;
  button: RefObject<HTMLButtonElement | null>;
  close(): void;
}) {
  const { t, translate } = useLocalization();
  const [level, setLevel] = useState<'commands' | 'panels'>('commands');
  const [commandIndex, setCommandIndex] = useState(0);
  const [panelIndex, setPanelIndex] = useState(0);
  const [inverting, setInverting] = useState(false);
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  const repositionMenu = () => {
    if (button.current && menu.current) placeMenu(button.current, menu.current);
  };
  const attachMenu = (element: HTMLDivElement | null) => {
    menu.current = element;
    if (!element) return;
    repositionMenu();
    if (focused.current) return;
    focused.current = true;
    element.focus();
  };
  useDismissal({
    open: true,
    inside: target => !!(menu.current?.contains(target) || button.current?.contains(target)),
    dismiss: by => {
      close();
      if (by === 'escape') button.current?.focus();
    },
  });
  const trackAlt = (event: KeyboardEvent) => setInverting(event.altKey);
  useWindowEvent('keydown', trackAlt, { capture: true });
  useWindowEvent('keyup', trackAlt, { capture: true });
  useWindowEvent('resize', repositionMenu);
  useDocumentEvent('scroll', repositionMenu, { capture: true });

  const commands: MenuCommand[] = workflows
    .filter(workflow => host.workflows[workflow.id]?.enabled)
    .flatMap(workflow =>
      workflow.commands.map(command => ({
        workflowId: workflow.id,
        command,
      })),
    );
  const workflowCount = new Set(commands.map(command => command.workflowId)).size;
  const resolveDispatchMethod = ({ workflowId, command }: MenuCommand, inverted: boolean) => {
    const configured = chooseCommandDispatchMethod(host.workflows, workflowId, command.id);
    return inverted ? invertDispatchMethod(configured) : configured;
  };
  const resolveShownMethod = (command: MenuCommand) => resolveDispatchMethod(command, inverting);
  const findLastDispatchPanel = (command: MenuCommand) => host.lastDispatchPanels.get(buildCommandKey(command));
  const panels = listProjectPanels(project).filter(canReceiveDispatch);
  const isResident = (panel: PanelView) => project.residentPanels.includes(panel);
  const expanded = level === 'panels' ? commands[commandIndex] : undefined;
  const dispatchPanels: {
    dispatchPanel: DispatchPanel;
    panelType: DispatchableType;
    panel?: PanelView;
    availability: DispatchAvailability | undefined;
  }[] = [
    ...dispatchableTypes.map(panelType => ({
      dispatchPanel: { kind: 'new', panelType } as const,
      panelType,
    })),
    ...panels.map(panel => ({
      dispatchPanel: { kind: 'existing', panelId: panel.id } as const,
      panelType: panel.type,
      panel,
    })),
  ].map(entry => ({
    ...entry,
    availability:
      expanded && checkDispatchAvailability(entry.panelType, entry.dispatchPanel.kind, resolveShownMethod(expanded)),
  }));
  const lastDispatchPanel = expanded && findLastDispatchPanel(expanded);
  const lastDispatchPanelKey = lastDispatchPanel && buildDispatchPanelKey(lastDispatchPanel);

  function showDispatchPanels(index: number) {
    const menuCommand = commands[index];
    if (!menuCommand) return;
    if (level === 'panels' && index === commandIndex) return;
    const last = findLastDispatchPanel(menuCommand),
      key = last && buildDispatchPanelKey(last);
    setCommandIndex(index);
    setPanelIndex(
      Math.max(
        0,
        dispatchPanels.findIndex(({ dispatchPanel }) => buildDispatchPanelKey(dispatchPanel) === key),
      ),
    );
    setLevel('panels');
  }
  async function dispatchToPanel(index: number, invert: boolean) {
    const menuCommand = expanded,
      entry = dispatchPanels[index];
    if (!menuCommand || !entry) return;
    const { dispatchPanel, panelType } = entry;
    if (
      checkDispatchAvailability(panelType, dispatchPanel.kind, resolveDispatchMethod(menuCommand, invert)).kind ===
      'unavailable'
    )
      return;
    const request: DispatchRequest = {
      issue: { number: issue.number, title: issue.title },
      workflowId: menuCommand.workflowId,
      commandId: menuCommand.command.id,
      dispatchPanel,
      invertMethod: invert,
    };
    close();
    const panelWatch = watchProjectPanels(project);
    try {
      const { method, panelId } = await window.workbench.dispatch(project.id, request);
      host.rememberLastDispatchPanel(buildCommandKey(menuCommand), dispatchPanel);
      if (method === DispatchMethod.fill) panelWatch.locateOnceShown(panelId, () => host.locate(project.id, panelId));
      else {
        panelWatch.stop();
        button.current?.focus();
      }
      host.onDispatched(method);
    } catch (error) {
      panelWatch.stop();
      host.report(toErrorMessage(error));
      button.current?.focus();
    }
  }
  function moveOrDispatchByKey(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const by = event.key === 'ArrowDown' ? 1 : -1;
      if (level === 'commands') setCommandIndex(moveIndexWithin(commands.length, by));
      else setPanelIndex(moveIndexWithin(dispatchPanels.length, by));
    } else if (event.key === 'ArrowLeft') {
      if (level === 'commands') showDispatchPanels(commandIndex);
    } else if (event.key === 'ArrowRight') setLevel('commands');
    else if (event.code === 'Space') {
      if (level === 'commands') showDispatchPanels(commandIndex);
      else void dispatchToPanel(panelIndex, event.altKey);
    } else if (event.key !== 'Enter') return;
    event.preventDefault();
  }

  const buildCommandElementId = (index: number) => `${menuId}-command-${index}`,
    buildPanelElementId = (index: number) => `${menuId}-panel-${index}`;
  const cursorPanel = expanded && dispatchPanels[panelIndex];
  const cursorAvailability = cursorPanel && cursorPanel.availability;
  const unavailableReasonId = `${menuId}-unavailable-reason`,
    unavailableHintId = `${menuId}-unavailable`;
  return (
    <div
      ref={attachMenu}
      className="dispatch-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t('dispatchMenu', { number: issue.number })}
      aria-describedby={commands.length ? undefined : `${menuId}-empty`}
      aria-activedescendant={
        commands.length ? (expanded ? buildPanelElementId(panelIndex) : buildCommandElementId(commandIndex)) : undefined
      }
      onKeyDown={moveOrDispatchByKey}
      onMouseDown={event => event.preventDefault()}
    >
      {!commands.length && (
        <p className="dispatch-empty" id={`${menuId}-empty`}>
          {t('noEnabledWorkflows')}
        </p>
      )}
      {commands.map((item, index) => {
        const { workflowId, command } = item;
        const method = resolveShownMethod(item);
        const startsWorkflow = commands.findIndex(other => other.workflowId === workflowId) === index;
        return (
          <Fragment key={buildCommandKey(item)}>
            {workflowCount > 1 && startsWorkflow && (
              <h4 className="dispatch-workflow">
                {t(
                  requireValue(
                    workflows.find(workflow => workflow.id === workflowId),
                    "the command's workflow",
                  ).name,
                )}
              </h4>
            )}
            {command.separatorBefore && <hr />}
            <button
              id={buildCommandElementId(index)}
              role="menuitem"
              tabIndex={-1}
              className={[index === commandIndex && 'cursor', expanded === item && 'expanded']
                .filter(Boolean)
                .join(' ')}
              aria-haspopup="menu"
              aria-expanded={expanded === item}
              onMouseEnter={() => showDispatchPanels(index)}
              onClick={() => showDispatchPanels(index)}
            >
              <span className="dispatch-caret" aria-hidden="true">
                ‹
              </span>
              <code>{command.skill}</code>
              <small className={`dispatch-method ${method}`}>{t(dispatchMethodLabels[method])}</small>
            </button>
          </Fragment>
        );
      })}
      {expanded && (
        <div
          className="dispatch-panels"
          role="menu"
          aria-label={t('dispatchPanels', { command: expanded.command.skill })}
        >
          {dispatchPanels.map(({ dispatchPanel, panelType, panel, availability }, index) => {
            const unavailable = availability?.kind === 'unavailable';
            return (
              <Fragment key={buildDispatchPanelKey(dispatchPanel)}>
                {index === dispatchableTypes.length && <hr />}
                <button
                  id={buildPanelElementId(index)}
                  role="menuitem"
                  tabIndex={-1}
                  className={[index === panelIndex && 'cursor', unavailable && 'unavailable'].filter(Boolean).join(' ')}
                  aria-disabled={unavailable || undefined}
                  aria-describedby={
                    unavailable && index === panelIndex ? `${unavailableReasonId} ${unavailableHintId}` : undefined
                  }
                  onMouseMove={() => setPanelIndex(index)}
                  onClick={event => void dispatchToPanel(index, event.altKey)}
                >
                  {panel ? (
                    <>
                      <span
                        className={`agent-mark ${panelType}`}
                        role="img"
                        aria-label={panelTypeDefinitions[panelType].name}
                      >
                        {panelTypeIcons[panelType]}
                      </span>
                      <ProcessingStatusIcon state={panel.status} />
                      <span className="dispatch-title">{panel.run?.title ?? t('untitled')}</span>
                      <small>
                        {panel.status && (
                          <>
                            <span>{t(panel.status)}</span>
                            <span aria-hidden="true"> · </span>
                          </>
                        )}
                        <span>{t(isResident(panel) ? 'residentPanel' : 'ephemeralPanel')}</span>
                      </small>
                    </>
                  ) : (
                    <>
                      <span className={`agent-mark ${panelType}`} aria-hidden="true">
                        {panelTypeIcons[panelType]}
                      </span>
                      {t('dispatchNew', {
                        panelType: panelTypeDefinitions[panelType].name,
                      })}
                      <small>{t(unavailable ? 'fillUnsupported' : 'ephemeralPanel')}</small>
                    </>
                  )}
                  {buildDispatchPanelKey(dispatchPanel) === lastDispatchPanelKey && (
                    <span className="dispatch-last">{t('lastDispatchPanel')}</span>
                  )}
                </button>
              </Fragment>
            );
          })}
          {cursorAvailability?.kind === 'unavailable' && (
            <div className="dispatch-preview">
              <span className="dispatch-unavailable-reason" id={unavailableReasonId}>
                {translate(cursorAvailability.reason)}
              </span>
              <span id={unavailableHintId}>{t('unavailablePanelHint')}</span>
            </div>
          )}
          {cursorPanel && cursorAvailability?.kind === 'available' && (
            <div className="dispatch-preview">
              <code>
                {buildCommandInstruction(cursorPanel.panelType, expanded.command, {
                  url: `…#${issue.number}`,
                  number: issue.number,
                  title: issue.title,
                })}
              </code>
              <span>
                {t(dispatchMethodLabels[resolveShownMethod(expanded)])}
                {inverting && ` ${t('dispatchInverted')}`}
              </span>
            </div>
          )}
        </div>
      )}
      <p className="dispatch-keys">{t('dispatchMenuKeys')}</p>
    </div>
  );
}
