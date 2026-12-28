import { Fragment, useId, useRef, useState, type RefObject } from 'react';
import { useLocalization } from '../common/Localization';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { panelTypeIcons } from '../common/panel-type-icons';
import { useDocumentEvent } from '../common/document-events';
import { useDismissal } from '../common/popover';
import { useWindowEvent } from '../common/window-events';
import { listProjectPanels, type ProjectView, type Settings } from '#shared/model';
import { panelTypeDefinitions } from '#shared/panel-types';
import { dispatchableTypes } from '#shared/dispatch/dispatch-declarations';
import { DispatchMethod, dispatchMethodLabels } from '#shared/dispatch/dispatch-method';
import type { DispatchRequest, DispatchPanel } from '#shared/dispatch/dispatch-request';
import { formatShortcut } from '#shared/settings/shortcuts';
import type { IssueSummary } from '#packages/forge/domain';
import type { DispatchRecordsHost } from './DispatchRecords';
import { toErrorMessage } from '#shared/caught-error';
import { presentDispatchMenu, type DispatchMenuState } from './dispatch-menu';
import './dispatch.css';

export interface DispatchHost extends DispatchRecordsHost {
  settingsByWorkflow: Settings['workflows'];
  openMenuShortcut: string;
  lastDispatchPanelsByCommand: ReadonlyMap<string, DispatchPanel>;
  rememberLastDispatchPanel(commandKey: string, dispatchPanel: DispatchPanel): void;
  onDispatched(method: DispatchMethod): void;
}

const dispatchClassName = 'dispatch';
export const hasDispatchButton = (scope: Element) => !!scope.querySelector(`.${dispatchClassName}`);

const moveIndexWithin = (itemCount: number, offset: number) => (index: number) =>
  Math.max(0, Math.min(itemCount - 1, index + offset));
const gapPx = 4,
  marginPx = 8;

function placeMenu(button: HTMLElement, menu: HTMLElement) {
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  const anchor = button.getBoundingClientRect();
  const topBelow = anchor.bottom + gapPx;
  const top =
    topBelow + menu.offsetHeight <= height - marginPx
      ? topBelow
      : Math.max(marginPx, anchor.top - gapPx - menu.offsetHeight);
  const right = width - anchor.right;
  Object.assign(menu.style, { top: `${top}px`, right: `${right}px` });
  const panelsMenu = menu.querySelector<HTMLElement>('.dispatch-panels'),
    command = menu.querySelector<HTMLElement>('[role=menuitem].expanded');
  if (!panelsMenu || !command) return;
  const fittedTop = Math.min(command.offsetTop - gapPx, height - marginPx - top - panelsMenu.offsetHeight);
  panelsMenu.style.top = `${Math.max(marginPx - top, fittedTop)}px`;
  panelsMenu.classList.toggle(
    'rightwards',
    width - right - menu.offsetWidth - gapPx - panelsMenu.offsetWidth < marginPx,
  );
}

function watchProjectPanels(project: ProjectView) {
  let shownProject: ProjectView | undefined = project;
  let awaitedPanel: { panelId: string; locate(): void } | undefined;
  const stopOrLocateAwaitedPanel = () => {
    if (!shownProject) stop();
    else if (awaitedPanel && listProjectPanels(shownProject).some(panel => panel.id === awaitedPanel?.panelId)) {
      stop();
      awaitedPanel.locate();
    }
  };
  const stop = window.workbench.subscribe(event => {
    if (event.kind !== 'snapshot') return;
    shownProject = event.snapshot.projects.find(item => item.id === project.id);
    stopOrLocateAwaitedPanel();
  });
  return {
    locateOnceShown(panelId: string, locate: () => void) {
      awaitedPanel = { panelId, locate };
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
    <div className={dispatchClassName} onClick={event => event.stopPropagation()}>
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
  const [commandIndex, setCommandIndex] = useState(0);
  const [expandedCommandKey, setExpandedCommandKey] = useState<string>();
  const [panelCursor, setPanelCursor] = useState<number>();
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
    isInside: target => !!(menu.current?.contains(target) || button.current?.contains(target)),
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

  const menuState: DispatchMenuState = {
    project,
    settingsByWorkflow: host.settingsByWorkflow,
    lastDispatchPanelsByCommand: host.lastDispatchPanelsByCommand,
    expandedCommandKey,
    panelCursor,
    invertMethod: inverting,
    issue,
  };
  const {
    commands,
    expandedCommand,
    dispatchPanels,
    lastDispatchPanelIndex,
    panelCursor: cursorIndex,
    preview,
  } = presentDispatchMenu(menuState);

  function showDispatchPanels(index: number) {
    const menuCommand = commands[index];
    if (!menuCommand || menuCommand === expandedCommand) return;
    setCommandIndex(index);
    setExpandedCommandKey(menuCommand.key);
    setPanelCursor(undefined);
  }
  async function dispatchToPanel(index: number, invert: boolean) {
    const { expandedCommand: menuCommand, dispatchPanels: entries } = presentDispatchMenu({
      ...menuState,
      invertMethod: invert,
    });
    const entry = entries[index];
    if (!menuCommand || !entry || entry.availability.kind === 'unavailable') return;
    const { dispatchPanel } = entry;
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
      const { method, panelId } = await window.workbench.dispatchIssue(project.id, request);
      host.rememberLastDispatchPanel(menuCommand.key, dispatchPanel);
      if (method === DispatchMethod.fill)
        panelWatch.locateOnceShown(panelId, () => host.locatePanel(project.id, panelId));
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
      const offset = event.key === 'ArrowDown' ? 1 : -1;
      if (!expandedCommand) setCommandIndex(moveIndexWithin(commands.length, offset));
      else setPanelCursor(moveIndexWithin(dispatchPanels.length, offset)(cursorIndex));
    } else if (event.key === 'ArrowLeft') {
      if (!expandedCommand) showDispatchPanels(commandIndex);
    } else if (event.key === 'ArrowRight') setExpandedCommandKey(undefined);
    else if (event.code === 'Space') {
      if (!expandedCommand) showDispatchPanels(commandIndex);
      else void dispatchToPanel(cursorIndex, event.altKey);
    } else if (event.key !== 'Enter') return;
    event.preventDefault();
  }

  const buildCommandElementId = (index: number) => `${menuId}-command-${index}`,
    buildPanelElementId = (index: number) => `${menuId}-panel-${index}`;
  const unavailableReasonId = `${menuId}-unavailable-reason`,
    unavailableHintId = `${menuId}-unavailable`;
  const activeItemId = expandedCommand ? buildPanelElementId(cursorIndex) : buildCommandElementId(commandIndex);
  return (
    <div
      ref={attachMenu}
      className="dispatch-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t('dispatchMenu', { number: issue.number })}
      aria-describedby={commands.length ? undefined : `${menuId}-empty`}
      aria-activedescendant={commands.length ? activeItemId : undefined}
      onKeyDown={moveOrDispatchByKey}
      onMouseDown={event => event.preventDefault()}
    >
      {!commands.length && (
        <p className="dispatch-empty" id={`${menuId}-empty`}>
          {t('noEnabledWorkflows')}
        </p>
      )}
      {commands.map((item, index) => {
        const { command, method, workflowHeading } = item;
        const expanded = item === expandedCommand;
        return (
          <Fragment key={item.key}>
            {workflowHeading && <h4 className="dispatch-workflow">{t(workflowHeading)}</h4>}
            {command.separatorBefore && <hr />}
            <button
              id={buildCommandElementId(index)}
              role="menuitem"
              tabIndex={-1}
              className={[index === commandIndex && 'cursor', expanded && 'expanded'].filter(Boolean).join(' ')}
              aria-haspopup="menu"
              aria-expanded={expanded}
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
      {expandedCommand && (
        <div
          className="dispatch-panels"
          role="menu"
          aria-label={t('dispatchPanels', { command: expandedCommand.command.skill })}
        >
          {dispatchPanels.map(({ key, panelType, panel, resident, availability }, index) => {
            const unavailable = availability.kind === 'unavailable';
            const cursor = index === cursorIndex;
            return (
              <Fragment key={key}>
                {index === dispatchableTypes.length && <hr />}
                <button
                  id={buildPanelElementId(index)}
                  role="menuitem"
                  tabIndex={-1}
                  className={[cursor && 'cursor', unavailable && 'unavailable'].filter(Boolean).join(' ')}
                  aria-disabled={unavailable || undefined}
                  aria-describedby={unavailable && cursor ? `${unavailableReasonId} ${unavailableHintId}` : undefined}
                  onMouseMove={() => setPanelCursor(index)}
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
                        <span>{t(resident ? 'residentPanel' : 'ephemeralPanel')}</span>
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
                      <small>{unavailable ? translate(availability.reason) : t('ephemeralPanel')}</small>
                    </>
                  )}
                  {index === lastDispatchPanelIndex && <span className="dispatch-last">{t('lastDispatchPanel')}</span>}
                </button>
              </Fragment>
            );
          })}
          {preview?.kind === 'unavailable' && (
            <div className="dispatch-preview">
              <span className="dispatch-unavailable-reason" id={unavailableReasonId}>
                {translate(preview.reason)}
              </span>
              <span id={unavailableHintId}>{t('unavailablePanelHint')}</span>
            </div>
          )}
          {preview?.kind === 'available' && (
            <div className="dispatch-preview">
              <code>{preview.instruction.text}</code>
              <span>
                {t(dispatchMethodLabels[preview.instruction.method])}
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
