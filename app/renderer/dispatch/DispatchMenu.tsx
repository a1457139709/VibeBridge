import { Fragment, useId, useRef, useState, type RefObject } from 'react';
import { useLocalization } from '../common/Localization';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { panelTypeIcons } from '../common/panel-type-icons';
import { useDocumentEvent } from '../common/document-events';
import { useDismissal } from '../common/popover';
import { useWindowEvent } from '../common/window-events';
import { projectPanels, type PanelView, type ProjectView, type Settings } from '../../shared/model';
import { dispatchableTypes, panelTypeDefinitions, type DispatchableType } from '../../shared/panel-types';
import { commandDispatchMethod, commandText, workflows, type WorkflowCommand } from '../../shared/settings/workflows';
import { DispatchMethod, dispatchMethodLabels, invertedDispatchMethod } from '../../shared/dispatch-method';
import { canReceiveDispatch, type DispatchRequest, type DispatchPanel } from '../../shared/dispatch';
import { displayShortcut } from '../../shared/settings/shortcuts';
import type { IssueSummary } from '../../shared/forge/forge';
import type { DispatchRecordsHost } from './DispatchRecords';
import { errorMessage } from '../../shared/caught-error';
import { requireValue } from '../common/required';
import { dispatchAvailability, type DispatchAvailability } from '../../shared/dispatch-availability';
import './dispatch.css';

export interface DispatchHost extends DispatchRecordsHost {
  workflows: Settings['workflows'];
  openMenuShortcut: string;
  lastDispatchPanels: ReadonlyMap<string, DispatchPanel>;
  rememberLastDispatchPanel(commandKey: string, dispatchPanel: DispatchPanel): void;
  onDispatched(method: DispatchMethod): void;
}

const dispatchClass = 'dispatch';
export const holdsDispatch = (scope: Element) => !!scope.querySelector(`.${dispatchClass}`);

interface MenuCommand {
  workflowId: string;
  command: WorkflowCommand;
}
export const commandKey = ({ workflowId, command }: MenuCommand) => `${workflowId}/${command.id}`;
const dispatchPanelKey = (dispatchPanel: DispatchPanel) =>
  dispatchPanel.kind === 'new' ? `new ${dispatchPanel.panelType}` : `existing ${dispatchPanel.panelId}`;

const step = (count: number, by: number) => (index: number) => Math.max(0, Math.min(count - 1, index + by));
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

function watchShownPanels(project: ProjectView) {
  let shown: ProjectView | undefined = project;
  let awaited: { panelId: string; locate(): void } | undefined;
  const settle = () => {
    if (!shown) stop();
    else if (awaited && projectPanels(shown).some(panel => panel.id === awaited?.panelId)) {
      stop();
      awaited.locate();
    }
  };
  const stop = window.workbench.subscribe(event => {
    if (event.kind !== 'snapshot') return;
    shown = event.snapshot.projects.find(item => item.id === project.id);
    settle();
  });
  return {
    locateOnceShown(panelId: string, locate: () => void) {
      awaited = { panelId, locate };
      settle();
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
  const openMenuLabel = displayShortcut(host.openMenuShortcut);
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
  const place = () => {
    if (button.current && menu.current) placeMenu(button.current, menu.current);
  };
  const attach = (element: HTMLDivElement | null) => {
    menu.current = element;
    if (!element) return;
    place();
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
  useWindowEvent('resize', place);
  useDocumentEvent('scroll', place, { capture: true });

  const commands: MenuCommand[] = workflows
    .filter(workflow => host.workflows[workflow.id]?.enabled)
    .flatMap(workflow => workflow.commands.map(command => ({ workflowId: workflow.id, command })));
  const workflowCount = new Set(commands.map(command => command.workflowId)).size;
  const effectiveMethod = ({ workflowId, command }: MenuCommand, inverted: boolean) => {
    const configured = commandDispatchMethod(host.workflows, workflowId, command.id);
    return inverted ? invertedDispatchMethod(configured) : configured;
  };
  const shownMethod = (command: MenuCommand) => effectiveMethod(command, inverting);
  const findLastDispatchPanel = (command: MenuCommand) => host.lastDispatchPanels.get(commandKey(command));
  const panels = projectPanels(project).filter(canReceiveDispatch);
  const resident = (panel: PanelView) => project.residentPanels.includes(panel);
  const expanded = level === 'panels' ? commands[commandIndex] : undefined;
  const dispatchPanels: {
    dispatchPanel: DispatchPanel;
    panelType: DispatchableType;
    panel?: PanelView;
    availability: DispatchAvailability | undefined;
  }[] = [
    ...dispatchableTypes.map(panelType => ({ dispatchPanel: { kind: 'new', panelType } as const, panelType })),
    ...panels.map(panel => ({
      dispatchPanel: { kind: 'existing', panelId: panel.id } as const,
      panelType: panel.type,
      panel,
    })),
  ].map(entry => ({
    ...entry,
    availability: expanded && dispatchAvailability(entry.panelType, entry.dispatchPanel.kind, shownMethod(expanded)),
  }));
  const lastDispatchPanel = expanded && findLastDispatchPanel(expanded);
  const lastDispatchPanelKey = lastDispatchPanel && dispatchPanelKey(lastDispatchPanel);

  function showDispatchPanels(index: number) {
    const menuCommand = commands[index];
    if (!menuCommand) return;
    if (level === 'panels' && index === commandIndex) return;
    const last = findLastDispatchPanel(menuCommand),
      key = last && dispatchPanelKey(last);
    setCommandIndex(index);
    setPanelIndex(
      Math.max(
        0,
        dispatchPanels.findIndex(({ dispatchPanel }) => dispatchPanelKey(dispatchPanel) === key),
      ),
    );
    setLevel('panels');
  }
  async function dispatch(index: number, invert: boolean) {
    const menuCommand = expanded,
      entry = dispatchPanels[index];
    if (!menuCommand || !entry) return;
    const { dispatchPanel, panelType } = entry;
    if (
      dispatchAvailability(panelType, dispatchPanel.kind, effectiveMethod(menuCommand, invert)).kind === 'unavailable'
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
    const shownPanels = watchShownPanels(project);
    try {
      const { method, panelId } = await window.workbench.dispatch(project.id, request);
      host.rememberLastDispatchPanel(commandKey(menuCommand), dispatchPanel);
      if (method === DispatchMethod.fill) shownPanels.locateOnceShown(panelId, () => host.locate(project.id, panelId));
      else {
        shownPanels.stop();
        button.current?.focus();
      }
      host.onDispatched(method);
    } catch (error) {
      shownPanels.stop();
      host.report(errorMessage(error));
      button.current?.focus();
    }
  }
  function keydown(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const by = event.key === 'ArrowDown' ? 1 : -1;
      if (level === 'commands') setCommandIndex(step(commands.length, by));
      else setPanelIndex(step(dispatchPanels.length, by));
    } else if (event.key === 'ArrowLeft') {
      if (level === 'commands') showDispatchPanels(commandIndex);
    } else if (event.key === 'ArrowRight') setLevel('commands');
    else if (event.code === 'Space') {
      if (level === 'commands') showDispatchPanels(commandIndex);
      else void dispatch(panelIndex, event.altKey);
    } else if (event.key !== 'Enter') return;
    event.preventDefault();
  }

  const commandElementId = (index: number) => `${menuId}-command-${index}`,
    panelElementId = (index: number) => `${menuId}-panel-${index}`;
  const cursorPanel = expanded && dispatchPanels[panelIndex];
  const cursorAvailability = cursorPanel && cursorPanel.availability;
  const unavailableReasonId = `${menuId}-unavailable-reason`,
    unavailableHintId = `${menuId}-unavailable`;
  return (
    <div
      ref={attach}
      className="dispatch-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t('dispatchMenu', { number: issue.number })}
      aria-describedby={commands.length ? undefined : `${menuId}-empty`}
      aria-activedescendant={
        commands.length ? (expanded ? panelElementId(panelIndex) : commandElementId(commandIndex)) : undefined
      }
      onKeyDown={keydown}
      onMouseDown={event => event.preventDefault()}
    >
      {!commands.length && (
        <p className="dispatch-empty" id={`${menuId}-empty`}>
          {t('noEnabledWorkflows')}
        </p>
      )}
      {commands.map((item, index) => {
        const { workflowId, command } = item;
        const method = shownMethod(item);
        const startsWorkflow = commands.findIndex(other => other.workflowId === workflowId) === index;
        return (
          <Fragment key={commandKey(item)}>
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
              id={commandElementId(index)}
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
              <Fragment key={dispatchPanelKey(dispatchPanel)}>
                {index === dispatchableTypes.length && <hr />}
                <button
                  id={panelElementId(index)}
                  role="menuitem"
                  tabIndex={-1}
                  className={[index === panelIndex && 'cursor', unavailable && 'unavailable'].filter(Boolean).join(' ')}
                  aria-disabled={unavailable || undefined}
                  aria-describedby={
                    unavailable && index === panelIndex ? `${unavailableReasonId} ${unavailableHintId}` : undefined
                  }
                  onMouseMove={() => setPanelIndex(index)}
                  onClick={event => void dispatch(index, event.altKey)}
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
                        <span>{t(resident(panel) ? 'residentPanel' : 'ephemeralPanel')}</span>
                      </small>
                    </>
                  ) : (
                    <>
                      <span className={`agent-mark ${panelType}`} aria-hidden="true">
                        {panelTypeIcons[panelType]}
                      </span>
                      {t('dispatchNew', { panelType: panelTypeDefinitions[panelType].name })}
                      <small>{t(unavailable ? 'fillUnsupported' : 'ephemeralPanel')}</small>
                    </>
                  )}
                  {dispatchPanelKey(dispatchPanel) === lastDispatchPanelKey && (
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
                {commandText(cursorPanel.panelType, expanded.command, {
                  url: `…#${issue.number}`,
                  number: issue.number,
                  title: issue.title,
                })}
              </code>
              <span>
                {t(dispatchMethodLabels[shownMethod(expanded)])}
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
