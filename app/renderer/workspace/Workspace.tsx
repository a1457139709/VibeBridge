import { useLocalization } from '../common/Localization';
import { panelTypeIcons } from '../common/panel-type-icons';
import {
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type PointerEvent,
} from 'react';
import { isPanelLimitReached, listProjectPanels, type PanelView } from '#packages/panels/domain';
import { type Layout, Axis, buildLayoutBoxes } from '#packages/panels/layout';
import type { ProjectView } from '#shared/project';
import type { Snapshot } from '#shared/snapshot';
import { type Run, RunState } from '#packages/runs/domain';
import { mountTerminal } from '../panels/terminals';
import { PanelTypePicker } from './PanelTypePicker';
import { createPanelGestures, type PanelGestureContext } from '../panels/panel-interactions';
import { updateCompactLayout } from '../panels/panel-measurement';
import { useResizeObserver } from '../common/resize-observer';
import { useWindowEvent } from '../common/window-events';
import { useDocumentEvent } from '../common/document-events';
import { requireValue } from '../common/required';
import { ShortcutAction } from '#packages/settings/shortcuts';
import { toErrorMessage } from '#shared/caught-error';
import { useWorkspacePanelLocation, type PanelLocation } from '../panels/panel-location';
import { findInputPanelId } from '../panels/workspace-view';
import { formatPanelTitle, formatSessionTitle } from '../panels/panel-title';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { PanelTray } from './PanelTray';
import { LayoutThumbnail } from './LayoutThumbnail';
import { chooseResidentSlot } from './layout-slots';
import { growExpandedPanel, useTrayFlight } from './tray-flight';
import { ProjectSummary, type ProjectSummaryActions } from './ProjectSummary';

export interface WorkspaceActions {
  runShortcut(action: ShortcutAction): boolean;
  applySnapshot(snapshot: Snapshot): void;
}

function TerminalView({ run }: { run: Run | undefined }) {
  const { t } = useLocalization();
  const runningRunId = run?.state === RunState.running ? run.id : undefined;
  const showTerminal = useCallback(
    (container: HTMLDivElement) => (runningRunId ? mountTerminal(runningRunId, container) : undefined),
    [runningRunId],
  );
  let runMessage: ReactNode = null;
  if (!run) runMessage = <div className="terminal-message muted">{t('starting')}</div>;
  else if (run.state === RunState.starting) runMessage = <div className="terminal-message">{t('launchPending')}</div>;
  else if (run.state === RunState.failed) runMessage = <div className="terminal-message">{t('launchFailed')}</div>;
  else if (run.state === RunState.stopped) runMessage = <div className="terminal-message">{t('runStopped')}</div>;
  return (
    <div className="terminal-container" ref={showTerminal}>
      {runMessage}
    </div>
  );
}

const fullAreaPosition: CSSProperties = { left: 0, top: 0, width: '100%', height: '100%', zIndex: 2 };

type SlotRole = { kind: 'shown' } | { kind: 'covered' } | { kind: 'revealed'; reveal(): void } | { kind: 'expanded' };

function RevealedSegment({ panel, reveal }: { panel: PanelView; reveal(): void }) {
  const { t } = useLocalization();
  return <button className="revealed-segment" aria-label={formatPanelTitle(t, panel)} onClick={reveal} />;
}

function PanelSlot({
  panel,
  position,
  focused,
  isInputPanel,
  slotRole,
  actions,
  selectPanel,
  selectFocusedPanel,
  startDrag,
  focusPanel,
}: {
  panel: PanelView;
  position: CSSProperties;
  focused: boolean;
  isInputPanel: boolean;
  slotRole: SlotRole;
  actions: ReactNode;
  selectPanel(): void;
  selectFocusedPanel(): void;
  startDrag?(event: PointerEvent<HTMLElement>): void;
  focusPanel(): void;
}) {
  const { t } = useLocalization();
  const title = formatSessionTitle(t, panel);
  const runId = panel.run?.id;
  const expanded = slotRole.kind === 'expanded';
  const covered = slotRole.kind === 'covered' || slotRole.kind === 'revealed';
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useResizeObserver(element, () => {
    if (element && !expanded) updateCompactLayout(element, runId);
  });
  return (
    <section
      ref={expanded ? growExpandedPanel : undefined}
      data-panel-id={panel.id}
      data-input-panel={isInputPanel || undefined}
      className={`panel-slot ${panel.type} ${expanded ? 'expanded' : ''} ${covered ? 'covered' : ''}`}
      style={position}
    >
      <div
        ref={setElement}
        inert={covered}
        className={`panel-frame ${focused ? 'focused' : ''}`}
        onMouseDown={event => {
          if (!(event.target instanceof Element && event.target.closest('.panel-header'))) selectPanel();
        }}
        onFocusCapture={selectFocusedPanel}
      >
        <header
          ref={header => {
            const frame = header?.parentElement;
            if (frame && !expanded) updateCompactLayout(frame, runId);
          }}
          className="panel-header"
          onPointerDown={startDrag}
          onClick={focusPanel}
        >
          <span className="agent-title" data-hint={title}>
            <span className="agent-symbols">
              <ProcessingStatusIcon state={panel.status} focusable />
              <span className="agent-mark" aria-hidden="true">
                {panelTypeIcons[panel.type]}
              </span>
            </span>
            <span className="session-title">{title}</span>
          </span>
          <span className="panel-actions">{actions}</span>
        </header>
        <TerminalView run={panel.run} />
      </div>
      {slotRole.kind === 'revealed' && <RevealedSegment panel={panel} reveal={slotRole.reveal} />}
    </section>
  );
}

function PanelAction({ label, perform, children }: { label: string; perform(): void; children: ReactNode }) {
  return (
    <button
      aria-label={label}
      draggable={false}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        perform();
      }}
    >
      {children}
    </button>
  );
}

export function Workspace({
  project,
  report,
  openLaunchCommands,
  location,
  visible,
  ref,
}: {
  project: ProjectView;
  report(message: string): void;
  openLaunchCommands(): void;
  location: PanelLocation;
  visible: boolean;
  ref: Ref<WorkspaceActions>;
}) {
  const { t, language } = useLocalization();
  const savedLayoutKey = JSON.stringify(project.layout);
  const [shown, setShown] = useState<{
    savedLayoutKey: string;
    layout: Layout | null;
    baseLayoutKey: string | undefined;
  }>({
    savedLayoutKey,
    layout: project.layout,
    baseLayoutKey: undefined,
  });
  let layout = shown.layout;
  if (shown.savedLayoutKey !== savedLayoutKey) {
    layout = shown.baseLayoutKey === savedLayoutKey ? shown.layout : project.layout;
    setShown({ savedLayoutKey, layout, baseLayoutKey: shown.baseLayoutKey });
  }
  const [adding, setAdding] = useState(false);
  const summary = useRef<ProjectSummaryActions>(null);
  const [gestures] = useState(createPanelGestures);
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [trayElement, setTrayElement] = useState<HTMLElement | null>(null);
  const layoutBoxes = buildLayoutBoxes(layout);
  const panelLocation = useWorkspacePanelLocation(location, project, [...layoutBoxes.boxesByPanelId.keys()]);
  const { selected: selectedPanelId, maximized: maximizedPanelId } = panelLocation;
  const expandedPanel = project.ephemeralPanels.find(panel => panel.id === panelLocation.expanded);
  const atPanelLimit = isPanelLimitReached(project);
  const docked = project.residentPanels.length > 0 || project.ephemeralPanels.length > 0;
  const flight = useTrayFlight({
    expandedPanelId: expandedPanel?.id,
    canvas,
    collapse: panelLocation.collapseExpandedPanel,
    report,
  });
  const { connectCanvas } = panelLocation;
  const { flyIntoTrayCard } = flight;
  const attachCanvas = useCallback(
    (element: HTMLDivElement) => {
      setCanvas(element);
      return connectCanvas(element, flyIntoTrayCard);
    },
    [connectCanvas, flyIntoTrayCard],
  );
  const saveLayout = (next: Layout) => {
    void window.workbench.saveLayout(project.id, next).catch(error => report(toErrorMessage(error)));
  };
  const placePanelInLayout = (panelId: string, next: Layout) => {
    const expandedPanelId = expandedPanel?.id;
    panelLocation.collapseExpandedPanel();
    void window.workbench.placePanelInLayout(project.id, { panelId, layout: next }).catch(error => {
      if (expandedPanelId) panelLocation.restoreExpandedPanel(expandedPanelId);
      report(toErrorMessage(error));
    });
  };
  const movePanelToTray = (panelId: string) => {
    if (maximizedPanelId === panelId) panelLocation.toggleMaximize(panelId);
    void window.workbench.movePanelToTray(project.id, panelId).catch(error => report(toErrorMessage(error)));
  };
  const buildGestureContext = (): PanelGestureContext => ({
    canvas: requireValue(canvas, 'the layout area'),
    project,
    shownLayout: layout,
    trayElement,
    language,
    visible,
    maximizedPanelId,
    expandedPanelId: expandedPanel?.id,
    showLayout: next => setShown(previous => ({ ...previous, layout: next })),
    holdShownLayout: baseLayoutKey => setShown(previous => ({ ...previous, baseLayoutKey })),
    commitLayout: saveLayout,
    placePanelInLayout,
    movePanelToTray,
  });
  useWindowEvent('blur', gestures.cancel);
  useWindowEvent('resize', gestures.cancel);
  useWindowEvent('keydown', gestures.cancelOnEscape, { capture: true });
  useDocumentEvent('visibilitychange', () => {
    if (document.hidden) gestures.cancel();
  });
  useDocumentEvent('click', gestures.suppressClickAfterDrag, { capture: true });
  const closePanel = (panelId: string) => {
    void window.workbench.closePanel(project.id, panelId).catch(error => report(toErrorMessage(error)));
  };
  const inputPanelId = findInputPanelId(panelLocation);
  const renderPanelSlot = ({
    panel,
    position,
    isFocused,
    action,
    slotRole,
  }: {
    panel: PanelView;
    position: CSSProperties;
    isFocused: boolean;
    action: ReactNode;
    slotRole: SlotRole;
  }) => (
    <PanelSlot
      key={panel.id}
      slotRole={slotRole}
      panel={panel}
      position={position}
      focused={isFocused}
      isInputPanel={panel.id === inputPanelId}
      selectPanel={() => panelLocation.selectPanel(panel.id)}
      selectFocusedPanel={() => panelLocation.selectFocusedPanel(panel.id)}
      focusPanel={() => panelLocation.focusPanel(panel.id)}
      startDrag={event =>
        gestures.startDrag(buildGestureContext(), { event: event.nativeEvent, handle: event.currentTarget }, panel.id)
      }
      actions={
        <>
          {action}
          <PanelAction label={t('closePanel')} perform={() => closePanel(panel.id)}>
            ×
          </PanelAction>
        </>
      }
    />
  );
  useImperativeHandle(ref, () => ({
    runShortcut(action) {
      if (adding) return false;
      if (action === ShortcutAction.addPanel && !atPanelLimit) {
        setAdding(true);
        return true;
      }
      const closingPanelId = inputPanelId;
      if (action === ShortcutAction.closePanel && closingPanelId) {
        closePanel(closingPanelId);
        return true;
      }
      if (action === ShortcutAction.maximizePanel) {
        if (expandedPanel) return true;
        if (selectedPanelId) panelLocation.toggleMaximize(selectedPanelId);
        return !!selectedPanelId;
      }
      if (action === ShortcutAction.expandPanel) {
        if (expandedPanel) {
          flight.collapseIntoCard();
          return true;
        }
        const expandingPanelId = panelLocation.lastExpanded ?? project.ephemeralPanels.at(-1)?.id;
        if (expandingPanelId) panelLocation.expandPanel(expandingPanelId);
        return true;
      }
      if (action === ShortcutAction.nextPanel || action === ShortcutAction.previousPanel) {
        return panelLocation.locateAdjacentPanel(action === ShortcutAction.nextPanel ? 1 : -1);
      }
      return false;
    },
    applySnapshot(snapshot) {
      gestures.cancelStaleGesture(snapshot.projects.find(item => item.id === project.id));
      summary.current?.restoreListFocus();
    },
  }));
  return (
    <div className={`workspace ${docked ? '' : 'dockless'}`}>
      <header className="workspace-toolbar">
        {visible && (
          <ProjectSummary
            ref={summary}
            panels={listProjectPanels(project)}
            locatePanel={panel => location.locatePanel(project.id, panel.id, panel.run?.id)}
          />
        )}
        <button aria-label={t('addPanel')} disabled={atPanelLimit} onClick={() => setAdding(true)}>
          ＋
        </button>
      </header>
      <div
        className="canvas"
        ref={attachCanvas}
        data-project-id={project.id}
        data-maximized-panel-id={maximizedPanelId}
        data-expanded-panel-id={expandedPanel?.id}
      >
        {!project.residentPanels.length && !expandedPanel && (
          <div className="empty">
            <p>{t('emptyProject')}</p>
            <button disabled={atPanelLimit} onClick={() => setAdding(true)}>
              ＋ {t('addPanel')}
            </button>
          </div>
        )}
        {project.residentPanels.map(panel => {
          const box = layoutBoxes.boxesByPanelId.get(panel.id);
          if (!box) return null;
          const position: CSSProperties = {
            ...(maximizedPanelId === panel.id
              ? fullAreaPosition
              : {
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                }),
            visibility: maximizedPanelId && maximizedPanelId !== panel.id ? 'hidden' : 'visible',
          };
          const slot = chooseResidentSlot(panel.id, box, { maximizedPanelId, ephemeralPanelExpanded: !!expandedPanel });
          return renderPanelSlot({
            panel,
            position,
            isFocused: !expandedPanel && selectedPanelId === panel.id,
            action: (
              <>
                <PanelAction label={t('moveToTray')} perform={() => movePanelToTray(panel.id)}>
                  ⇣
                </PanelAction>
                <PanelAction
                  label={maximizedPanelId === panel.id ? t('restorePanel') : t('enlargePanel')}
                  perform={() => panelLocation.toggleMaximize(panel.id)}
                >
                  ⤢
                </PanelAction>
              </>
            ),
            slotRole:
              slot === 'revealed'
                ? { kind: 'revealed', reveal: () => location.locatePanel(project.id, panel.id) }
                : { kind: slot },
          });
        })}
        {expandedPanel &&
          renderPanelSlot({
            panel: expandedPanel,
            position: {},
            isFocused: true,
            action: (
              <PanelAction label={t('collapsePanel')} perform={flight.collapseIntoCard}>
                ⌄
              </PanelAction>
            ),
            slotRole: { kind: 'expanded' },
          })}
        {!maximizedPanelId &&
          !expandedPanel &&
          layoutBoxes.dividers.map(divider => {
            const { box, axis, ratio } = divider;
            const style: CSSProperties =
              axis === Axis.row
                ? {
                    left: `calc(${(box.x + box.width * ratio) * 100}% - 4px)`,
                    top: `${box.y * 100}%`,
                    width: 8,
                    height: `${box.height * 100}%`,
                    cursor: 'col-resize',
                  }
                : {
                    left: `${box.x * 100}%`,
                    top: `calc(${(box.y + box.height * ratio) * 100}% - 4px)`,
                    height: 8,
                    width: `${box.width * 100}%`,
                    cursor: 'row-resize',
                  };
            return (
              <div
                key={divider.path.join('.')}
                role="separator"
                aria-orientation={axis === Axis.row ? 'vertical' : 'horizontal'}
                className="divider"
                style={style}
                onPointerDown={event =>
                  gestures.startResize(
                    buildGestureContext(),
                    { event: event.nativeEvent, handle: event.currentTarget },
                    divider,
                  )
                }
              />
            );
          })}
      </div>
      {docked && (
        <div className="workspace-dock">
          {project.layout && (
            <>
              <LayoutThumbnail
                layout={project.layout}
                residentPanels={project.residentPanels}
                canvas={canvas}
                selectedPanelId={expandedPanel ? undefined : selectedPanelId}
                maximizedPanelId={maximizedPanelId}
                locatePanel={panelId => location.locatePanel(project.id, panelId)}
              />
              <span className="dock-divider" aria-hidden="true" />
            </>
          )}
          <PanelTray
            ref={setTrayElement}
            ephemeralPanels={project.ephemeralPanels}
            expandedPanelId={expandedPanel?.id}
            landedPanelId={flight.landedPanelId}
            expand={panelLocation.expandPanel}
            collapse={flight.collapseIntoCard}
            clearLandedPanel={flight.clearLandedPanel}
            startDrag={(event, panelId) =>
              gestures.startDrag(
                buildGestureContext(),
                { event: event.nativeEvent, handle: event.currentTarget },
                panelId,
              )
            }
          />
        </div>
      )}
      {adding && (
        <PanelTypePicker
          projectId={project.id}
          atPanelLimit={atPanelLimit}
          close={() => setAdding(false)}
          onPanelAdded={panelId => {
            setAdding(false);
            panelLocation.expandAddedPanel(panelId);
          }}
          openLaunchCommands={openLaunchCommands}
        />
      )}
    </div>
  );
}
