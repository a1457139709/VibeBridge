import type { Language } from '#packages/localization/index';
import type { Layout, Divider } from '#packages/panels/layout';
import type { ProjectView } from '#shared/project';
import { capturePointer } from '../common/pointer-capture';
import { createDragPreview } from './panel-drag';
import { updateCompactLayout } from './panel-measurement';
import { createResizePreview } from './panel-resize';

export interface PanelGestureContext {
  canvas: HTMLElement;
  project: ProjectView;
  shownLayout: Layout | null;
  trayElement: HTMLElement | null;
  language: Language;
  visible: boolean;
  maximizedPanelId: string | undefined;
  expandedPanelId: string | undefined;
  showLayout(layout: Layout | null): void;
  holdShownLayout(baseLayoutKey: string | undefined): void;
  commitLayout(layout: Layout): void;
  placePanelInLayout(panelId: string, layout: Layout): void;
  movePanelToTray(panelId: string): void;
}

interface SavedState {
  layoutKey: string;
  layout: Layout | null;
  residentPanelsKey: string;
  ephemeralPanelsKey: string;
}

type GestureKind = 'drag' | 'resize';

interface PointerGrab {
  event: PointerEvent;
  handle: HTMLElement;
}

interface GesturePreview<T> {
  move(event: PointerEvent): void;
  finishMove(event: PointerEvent): T | undefined;
  dispose(): void;
}

interface TrackedGesture<T> {
  kind: GestureKind;
  context: PanelGestureContext;
  grab: PointerGrab;
  preview: GesturePreview<T>;
  commit(result: T): void;
}

interface Gesture {
  kind: GestureKind;
  context: PanelGestureContext;
  baseLayoutKey: string;
  bounds: DOMRect;
  saved: SavedState;
  frameRequestId: number | undefined;
  cancel(): void;
}

const toSavedState = (project: ProjectView): SavedState => ({
  layoutKey: JSON.stringify(project.layout),
  layout: project.layout,
  residentPanelsKey: JSON.stringify(project.residentPanels.map(panel => [panel.id, panel.type])),
  ephemeralPanelsKey: JSON.stringify(project.ephemeralPanels.map(panel => panel.id)),
});

function updateResidentCompactLayouts({ canvas, project }: PanelGestureContext) {
  for (const panel of project.residentPanels) {
    const element = canvas.querySelector<HTMLElement>(`[data-panel-id="${CSS.escape(panel.id)}"] .panel-frame`);
    if (element) updateCompactLayout(element, panel.run?.id);
  }
}

function hasAreaChanged({ context: { canvas, maximizedPanelId, expandedPanelId }, bounds }: Gesture) {
  const currentBounds = canvas.getBoundingClientRect();
  return (
    !canvas.isConnected ||
    !canvas.getClientRects().length ||
    bounds.x !== currentBounds.x ||
    bounds.y !== currentBounds.y ||
    bounds.width !== currentBounds.width ||
    bounds.height !== currentBounds.height ||
    canvas.dataset.maximizedPanelId !== maximizedPanelId ||
    canvas.dataset.expandedPanelId !== expandedPanelId
  );
}

export function createPanelGestures() {
  let activeGesture: Gesture | undefined;
  let clickSuppressed = false;
  const cancel = () => activeGesture?.cancel();
  const isPointerAvailable = ({ canvas, visible }: PanelGestureContext, event: PointerEvent) =>
    !activeGesture && visible && event.button === 0 && canvas.isConnected && !!canvas.getClientRects().length;
  const isGestureAvailable = (context: PanelGestureContext, event: PointerEvent) =>
    isPointerAvailable(context, event) &&
    !context.maximizedPanelId &&
    !context.expandedPanelId &&
    !!context.shownLayout;
  const watchCanvasArea = (gesture: Gesture) => {
    gesture.frameRequestId = undefined;
    if (hasAreaChanged(gesture)) gesture.cancel();
    if (activeGesture === gesture) gesture.frameRequestId = requestAnimationFrame(() => watchCanvasArea(gesture));
  };
  const trackGesture = <T>({ kind, context, grab: { event, handle }, preview, commit }: TrackedGesture<T>) => {
    const baseLayoutKey = JSON.stringify(context.shownLayout);
    const gesture: Gesture = {
      kind,
      context,
      baseLayoutKey,
      bounds: context.canvas.getBoundingClientRect(),
      frameRequestId: undefined,
      saved: toSavedState(context.project),
      cancel: () => {},
    };
    gesture.cancel = capturePointer(handle, event.pointerId, {
      onMove(pointer) {
        if (hasAreaChanged(gesture)) gesture.cancel();
        else preview.move(pointer);
      },
      onFinish(committed, release) {
        const next = committed && release && !hasAreaChanged(gesture) ? preview.finishMove(release) : undefined;
        activeGesture = undefined;
        if (gesture.frameRequestId !== undefined) cancelAnimationFrame(gesture.frameRequestId);
        gesture.frameRequestId = undefined;
        preview.dispose();
        context.canvas.classList.remove('resizing');
        context.holdShownLayout(undefined);
        if (next) commit(next);
        else if (kind === 'resize') context.showLayout(gesture.saved.layout);
        updateResidentCompactLayouts(context);
      },
    });
    activeGesture = gesture;
    context.holdShownLayout(baseLayoutKey);
    if (kind === 'resize') context.canvas.classList.add('resizing');
    gesture.frameRequestId = requestAnimationFrame(() => watchCanvasArea(gesture));
  };
  return {
    cancel,
    startDrag(context: PanelGestureContext, grab: PointerGrab, panelId: string) {
      const { event, handle } = grab;
      const control = event.target instanceof Element ? event.target.closest('button, [role="menu"]') : null;
      if (control && control !== handle) return;
      const { residentPanels } = context.project;
      const resident = residentPanels.find(panel => panel.id === panelId);
      const source = resident ?? context.project.ephemeralPanels.find(panel => panel.id === panelId);
      if (
        !source ||
        (resident
          ? !isGestureAvailable(context, event)
          : !isPointerAvailable(context, event) || !!context.maximizedPanelId)
      )
        return;
      event.preventDefault();
      clickSuppressed = false;
      const preview = createDragPreview({
        event,
        canvas: context.canvas,
        source: { id: source.id, type: source.type },
        residentPanels,
        layout: context.shownLayout,
        element: resident ? undefined : (handle.closest<HTMLElement>('.panel-frame') ?? handle),
        tray: context.trayElement,
        language: context.language,
        onDragStart: () => {
          clickSuppressed = true;
        },
      });
      trackGesture({
        kind: 'drag',
        context,
        grab,
        preview,
        commit: result => {
          if (result.kind === 'tray') context.movePanelToTray(panelId);
          else if (resident) {
            context.showLayout(result.layout);
            context.commitLayout(result.layout);
          } else context.placePanelInLayout(panelId, result.layout);
        },
      });
    },
    startResize(context: PanelGestureContext, grab: PointerGrab, divider: Divider) {
      const { event } = grab;
      const layout = context.shownLayout;
      if (!isGestureAvailable(context, event) || !layout) return;
      event.preventDefault();
      const preview = createResizePreview({
        event,
        canvas: context.canvas,
        layout,
        divider,
        showLayout: context.showLayout,
      });
      if (preview)
        trackGesture({
          kind: 'resize',
          context,
          grab,
          preview,
          commit: next => {
            context.showLayout(next);
            context.commitLayout(next);
          },
        });
    },
    cancelStaleGesture(project: ProjectView | undefined) {
      const gesture = activeGesture;
      if (!gesture) return;
      if (!project) {
        gesture.cancel();
        return;
      }
      const saved = toSavedState(project);
      const invalidated =
        (saved.layoutKey !== gesture.saved.layoutKey && saved.layoutKey !== gesture.baseLayoutKey) ||
        saved.residentPanelsKey !== gesture.saved.residentPanelsKey ||
        saved.ephemeralPanelsKey !== gesture.saved.ephemeralPanelsKey;
      gesture.saved = saved;
      if (invalidated) gesture.cancel();
    },
    cancelOnEscape(event: KeyboardEvent) {
      if (activeGesture && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      }
    },
    suppressClickAfterDrag(event: MouseEvent) {
      const target = event.target;
      if (
        clickSuppressed &&
        target instanceof Element &&
        (target.closest('.tray-card') || (target.closest('.panel-header') && !target.closest('button, [role="menu"]')))
      ) {
        clickSuppressed = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
