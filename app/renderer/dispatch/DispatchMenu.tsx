import { Fragment, useId, useRef, useState, type RefObject } from 'react';
import { useLocalization } from '../common/Localization';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { panelTypeIcons } from '../common/panel-type-icons';
import { useDocumentEvent } from '../common/document-events';
import { useDismissal } from '../common/popover';
import { useWindowEvent } from '../common/window-events';
import { listProjectPanels } from '#packages/panels/domain';
import type { ProjectView } from '#shared/project';
import type { Settings } from '#packages/settings/domain';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { listDispatchCommands, type DispatchResult } from '#packages/dispatch/domain';
import { formatShortcut } from '#packages/settings/shortcuts';
import type { IssueSummary } from '#packages/forge/domain';
import type { DispatchRecordsHost } from './DispatchRecords';
import { toErrorMessage } from '#shared/caught-error';
import { presentDispatchMenu } from './dispatch-menu';
import './dispatch.css';

export interface DispatchHost extends DispatchRecordsHost {
  settingsByWorkflow: Settings['workflows'];
  openMenuShortcut: string;
  lastDispatchPanelOptionKeysByCommand: ReadonlyMap<string, string>;
  rememberLastDispatchPanel(commandKey: string, optionKey: string): void;
  onDispatched(result: DispatchResult): void;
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

type DispatchedIssue = Pick<IssueSummary, 'number'>;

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
  const [optionCursor, setOptionCursor] = useState<number>();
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

  const listCommands = (invertMethod: boolean) =>
    listDispatchCommands({
      settingsByWorkflow: host.settingsByWorkflow,
      panels: listProjectPanels(project),
      issueNumber: issue.number,
      invertMethod,
    });
  const {
    commands,
    expandedCommand,
    options,
    lastDispatchPanelOptionIndex,
    optionCursor: cursorIndex,
    cursorOption,
  } = presentDispatchMenu({
    commands: listCommands(inverting),
    lastDispatchPanelOptionKeysByCommand: host.lastDispatchPanelOptionKeysByCommand,
    expandedCommandKey,
    optionCursor,
  });
  const firstExistingPanelOptionIndex = options.findIndex(option => option.panel);

  function showOptions(index: number) {
    const menuCommand = commands[index];
    if (!menuCommand || menuCommand === expandedCommand) return;
    setCommandIndex(index);
    setExpandedCommandKey(menuCommand.key);
    setOptionCursor(undefined);
  }
  async function dispatchToPanel(optionKey: string | undefined, invertMethod: boolean) {
    const command = listCommands(invertMethod).find(item => item.key === expandedCommandKey);
    const option = command?.options.find(item => item.key === optionKey);
    if (!command || option?.kind !== 'available') return;
    close();
    const panelWatch = watchProjectPanels(project);
    try {
      const result = await window.workbench.dispatchIssue(project.id, option.request);
      host.rememberLastDispatchPanel(command.key, option.key);
      if (result.submitted) {
        panelWatch.stop();
        button.current?.focus();
      } else panelWatch.locateOnceShown(result.panelId, () => host.locatePanel(project.id, result.panelId));
      host.onDispatched(result);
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
      else setOptionCursor(moveIndexWithin(options.length, offset)(cursorIndex));
    } else if (event.key === 'ArrowLeft') {
      if (!expandedCommand) showOptions(commandIndex);
    } else if (event.key === 'ArrowRight') setExpandedCommandKey(undefined);
    else if (event.code === 'Space') {
      if (!expandedCommand) showOptions(commandIndex);
      else void dispatchToPanel(cursorOption?.key, event.altKey);
    } else if (event.key !== 'Enter') return;
    event.preventDefault();
  }

  const buildCommandElementId = (index: number) => `${menuId}-command-${index}`,
    buildOptionElementId = (index: number) => `${menuId}-option-${index}`;
  const unavailableReasonId = `${menuId}-unavailable-reason`,
    unavailableHintId = `${menuId}-unavailable`;
  const activeItemId = expandedCommand ? buildOptionElementId(cursorIndex) : buildCommandElementId(commandIndex);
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
        const { skill, separatorBefore, method, methodLabel, workflowHeading } = item;
        const expanded = item === expandedCommand;
        return (
          <Fragment key={item.key}>
            {workflowHeading && <h4 className="dispatch-workflow">{t(workflowHeading)}</h4>}
            {separatorBefore && <hr />}
            <button
              id={buildCommandElementId(index)}
              role="menuitem"
              tabIndex={-1}
              className={[index === commandIndex && 'cursor', expanded && 'expanded'].filter(Boolean).join(' ')}
              aria-haspopup="menu"
              aria-expanded={expanded}
              onMouseEnter={() => showOptions(index)}
              onClick={() => showOptions(index)}
            >
              <span className="dispatch-caret" aria-hidden="true">
                ‹
              </span>
              <code>{skill}</code>
              <small className={`dispatch-method ${method}`}>{t(methodLabel)}</small>
            </button>
          </Fragment>
        );
      })}
      {expandedCommand && (
        <div
          className="dispatch-panels"
          role="menu"
          aria-label={t('dispatchPanels', { command: expandedCommand.skill })}
        >
          {options.map((option, index) => {
            const { key, panelType, panel } = option;
            const unavailable = option.kind === 'unavailable';
            const cursor = index === cursorIndex;
            return (
              <Fragment key={key}>
                {index === firstExistingPanelOptionIndex && <hr />}
                <button
                  id={buildOptionElementId(index)}
                  role="menuitem"
                  tabIndex={-1}
                  className={[cursor && 'cursor', unavailable && 'unavailable'].filter(Boolean).join(' ')}
                  aria-disabled={unavailable || undefined}
                  aria-describedby={unavailable && cursor ? `${unavailableReasonId} ${unavailableHintId}` : undefined}
                  onMouseMove={() => setOptionCursor(index)}
                  onClick={event => void dispatchToPanel(key, event.altKey)}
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
                        <span>{t(project.residentPanels.includes(panel) ? 'residentPanel' : 'ephemeralPanel')}</span>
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
                      <small>{unavailable ? translate(option.reason) : t('ephemeralPanel')}</small>
                    </>
                  )}
                  {index === lastDispatchPanelOptionIndex && (
                    <span className="dispatch-last">{t('lastDispatchPanel')}</span>
                  )}
                </button>
              </Fragment>
            );
          })}
          {cursorOption?.kind === 'unavailable' && (
            <div className="dispatch-preview">
              <span className="dispatch-unavailable-reason" id={unavailableReasonId}>
                {translate(cursorOption.reason)}
              </span>
              <span id={unavailableHintId}>{t('unavailablePanelHint')}</span>
            </div>
          )}
          {cursorOption?.kind === 'available' && (
            <div className="dispatch-preview">
              <code>{cursorOption.preview}</code>
              <span>
                {t(expandedCommand.methodLabel)}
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
