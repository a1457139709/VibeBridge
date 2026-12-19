import { useLocalization } from '../../localization/renderer';
import { panelTypeIcons } from '../../panel-types/renderer';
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
import { type Run } from '../../runs/contract';
import { type Layout, Axis, buildLayoutBoxes } from '../../layout/contract';
import { RunState } from '../../terminal/contract';
import { listProjectPanels, type Panel, type Project, type WorkspaceSnapshot } from './project';
import { mountTerminal } from './terminals';
import { PanelTypePicker } from './panel-type-picker';
import { createPanelGestures, type PanelGestureContext } from './panel-interactions';
import { updateCompactLayout } from './panel-measurement';
import { useResizeObserver } from '../../ui/resize-observer';
import { useWindowEvent } from '../../ui/window-events';
import { useDocumentEvent } from '../../ui/document-events';
import { requireValue } from '../../kit/require-value';
import { ShortcutAction } from '../../shortcuts/contract';
import { toErrorMessage } from '../../kit/caught-error';
import { findInputPanelId, useWorkspacePanelLocation, type PanelLocation } from './panel-location';
import { formatPanelTitle, formatSessionTitle } from './panel-title';
import { ProcessingStatusIcon } from '../../agent-status/renderer';
import { PanelTray } from './panel-tray';
import { LayoutThumbnail } from './layout-thumbnail';
import { chooseResidentSlot } from './layout-slots';
import { growExpandedPanel, useTrayFlight } from './tray-flight';
import { ProjectSummary, type ProjectSummaryActions } from './project-summary';
import type { PanelRequests } from './panel-requests';

export interface WorkspaceActions {
  runShortcut(action: ShortcutAction): boolean;
  applySnapshot(snapshot: WorkspaceSnapshot): void;
}

function TerminalView({ run }: { run: Run | undefined }) {
  const { t } = useLocalization();
  const runningId = run?.state === RunState.running ? run.id : undefined;
  const showTerminal = useCallback(
    (container: HTMLDivElement) => (runningId ? mountTerminal(runningId, container) : undefined),
    [runningId],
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

function RevealedSegment({ panel, reveal }: { panel: Panel; reveal(): void }) {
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
  panel: Panel;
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
  atPanelLimit,
  report,
  openLaunchCommands,
  location,
  visible,
  ref,
}: {
  project: Project;
  atPanelLimit: boolean;
  report(message: string): void;
  openLaunchCommands(): void;
  location: PanelLocation;
  visible: boolean;
  ref: Ref<WorkspaceActions>;
}) {
  const workbench: PanelRequests = window.workbench;
  const { t, language } = useLocalization();
  const savedLayout = JSON.stringify(project.layout);
  const [shown, setShown] = useState<{ saved: string; layout: Layout | null; base: string | undefined }>({
    saved: savedLayout,
    layout: project.layout,
    base: undefined,
  });
  let layout = shown.layout;
  if (shown.saved !== savedLayout) {
    layout = shown.base === savedLayout ? shown.layout : project.layout;
    setShown({ saved: savedLayout, layout, base: shown.base });
  }
  const [adding, setAdding] = useState(false);
  const summary = useRef<ProjectSummaryActions>(null);
  const [gestures] = useState(createPanelGestures);
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null);
  const [trayElement, setTrayElement] = useState<HTMLElement | null>(null);
  const positions = buildLayoutBoxes(layout);
  const panelLocation = useWorkspacePanelLocation(location, project, [...positions.panels.keys()]);
  const { selected, maximized } = panelLocation;
  const expandedPanel = project.ephemeralPanels.find(panel => panel.id === panelLocation.expanded);
  const docked = project.residentPanels.length > 0 || project.ephemeralPanels.length > 0;
  const flight = useTrayFlight({
    expandedPanelId: expandedPanel?.id,
    canvas,
    collapse: panelLocation.collapse,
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
    void workbench.saveLayout(project.id, next).catch(error => report(toErrorMessage(error)));
  };
  const placeInLayout = (panelId: string, next: Layout) => {
    const expanded = expandedPanel?.id;
    panelLocation.collapse();
    void workbench.placeInLayout(project.id, { panelId, layout: next }).catch(error => {
      if (expanded) panelLocation.restoreExpanded(expanded);
      report(toErrorMessage(error));
    });
  };
  const moveToTray = (panelId: string) => {
    if (maximized === panelId) panelLocation.toggleMaximize(panelId);
    void workbench.moveToTray(project.id, panelId).catch(error => report(toErrorMessage(error)));
  };
  const gestureContext = (): PanelGestureContext => ({
    canvas: requireValue(canvas, 'the layout area'),
    project,
    shownLayout: layout,
    trayElement,
    language,
    visible,
    maximizedPanelId: maximized,
    expandedPanelId: expandedPanel?.id,
    showLayout: next => setShown(previous => ({ ...previous, layout: next })),
    holdShownLayout: base => setShown(previous => ({ ...previous, base })),
    commitLayout: saveLayout,
    placeInLayout,
    moveToTray,
  });
  useWindowEvent('blur', gestures.cancel);
  useWindowEvent('resize', gestures.cancel);
  useWindowEvent('keydown', gestures.cancelOnEscape, { capture: true });
  useDocumentEvent('visibilitychange', () => {
    if (document.hidden) gestures.cancel();
  });
  useDocumentEvent('click', gestures.suppressClickAfterDrag, { capture: true });
  const close = (panelId: string) => {
    void workbench.closePanel(project.id, panelId).catch(error => report(toErrorMessage(error)));
  };
  const inputPanelId = findInputPanelId(panelLocation);
  const renderPanelSlot = ({
    panel,
    position,
    isFocused,
    action,
    slotRole,
  }: {
    panel: Panel;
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
        gestures.startDrag(gestureContext(), { event: event.nativeEvent, handle: event.currentTarget }, panel.id)
      }
      actions={
        <>
          {action}
          <PanelAction label={t('closePanel')} perform={() => close(panel.id)}>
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
      const closing = inputPanelId;
      if (action === ShortcutAction.closePanel && closing) {
        close(closing);
        return true;
      }
      if (action === ShortcutAction.maximizePanel) {
        if (expandedPanel) return true;
        if (selected) panelLocation.toggleMaximize(selected);
        return !!selected;
      }
      if (action === ShortcutAction.expandPanel) {
        if (expandedPanel) {
          flight.collapseIntoCard();
          return true;
        }
        const expanding = panelLocation.lastExpanded ?? project.ephemeralPanels.at(-1)?.id;
        if (expanding) panelLocation.expand(expanding);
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
            locate={panel => location.locatePanel(project.id, panel.id, panel.run?.id)}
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
        data-maximized-panel-id={maximized}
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
          const box = positions.panels.get(panel.id);
          if (!box) return null;
          const position: CSSProperties = {
            ...(maximized === panel.id
              ? fullAreaPosition
              : {
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                }),
            visibility: maximized && maximized !== panel.id ? 'hidden' : 'visible',
          };
          const slot = chooseResidentSlot(panel.id, box, { maximized, ephemeralPanelExpanded: !!expandedPanel });
          return renderPanelSlot({
            panel,
            position,
            isFocused: !expandedPanel && selected === panel.id,
            action: (
              <>
                <PanelAction label={t('moveToTray')} perform={() => moveToTray(panel.id)}>
                  ⇣
                </PanelAction>
                <PanelAction
                  label={maximized === panel.id ? t('restorePanel') : t('enlargePanel')}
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
        {!maximized &&
          !expandedPanel &&
          positions.dividers.map(divider => {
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
                    gestureContext(),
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
                selectedPanelId={expandedPanel ? undefined : selected}
                maximizedPanelId={maximized}
                locate={panelId => location.locatePanel(project.id, panelId)}
              />
              <span className="dock-divider" aria-hidden="true" />
            </>
          )}
          <PanelTray
            ref={setTrayElement}
            ephemeralPanels={project.ephemeralPanels}
            expandedPanelId={expandedPanel?.id}
            landedPanelId={flight.landedPanelId}
            expand={panelLocation.expand}
            collapse={flight.collapseIntoCard}
            clearLandedPanel={flight.clearLandedPanel}
            startDrag={(event, panelId) =>
              gestures.startDrag(gestureContext(), { event: event.nativeEvent, handle: event.currentTarget }, panelId)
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
