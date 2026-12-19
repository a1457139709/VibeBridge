import type { Layout } from '../../shared/model';
import type { Language } from '../../packages/localization/localization';
import type { ProjectView } from '../../snapshot';
import type { Divider } from '../../shared/layout';
import { capturePointer } from '../../packages/ui/pointer-capture';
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
  holdShownLayout(base: string | undefined): void;
  commitLayout(layout: Layout): void;
  placeInLayout(panelId: string, layout: Layout): void;
  moveToTray(panelId: string): void;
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
  base: string;
  bounds: DOMRect;
  saved: SavedState;
  frame: number | undefined;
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
  const after = canvas.getBoundingClientRect();
  return (
    !canvas.isConnected ||
    !canvas.getClientRects().length ||
    bounds.x !== after.x ||
    bounds.y !== after.y ||
    bounds.width !== after.width ||
    bounds.height !== after.height ||
    canvas.dataset.maximizedPanelId !== maximizedPanelId ||
    canvas.dataset.expandedPanelId !== expandedPanelId
  );
}

export function createPanelGestures() {
  let active: Gesture | undefined;
  let suppressClick = false;
  const cancel = () => active?.cancel();
  const pointerAvailable = ({ canvas, visible }: PanelGestureContext, event: PointerEvent) =>
    !active && visible && event.button === 0 && canvas.isConnected && !!canvas.getClientRects().length;
  const available = (context: PanelGestureContext, event: PointerEvent) =>
    pointerAvailable(context, event) && !context.maximizedPanelId && !context.expandedPanelId && !!context.shownLayout;
  const watch = (gesture: Gesture) => {
    gesture.frame = undefined;
    if (hasAreaChanged(gesture)) gesture.cancel();
    if (active === gesture) gesture.frame = requestAnimationFrame(() => watch(gesture));
  };
  const track = <T>({ kind, context, grab: { event, handle }, preview, commit }: TrackedGesture<T>) => {
    const base = JSON.stringify(context.shownLayout);
    const gesture: Gesture = {
      kind,
      context,
      base,
      bounds: context.canvas.getBoundingClientRect(),
      frame: undefined,
      saved: toSavedState(context.project),
      cancel: () => {},
    };
    gesture.cancel = capturePointer(handle, event.pointerId, {
      move(pointer) {
        if (hasAreaChanged(gesture)) gesture.cancel();
        else preview.move(pointer);
      },
      finish(committed, release) {
        const next = committed && release && !hasAreaChanged(gesture) ? preview.finishMove(release) : undefined;
        active = undefined;
        if (gesture.frame !== undefined) cancelAnimationFrame(gesture.frame);
        gesture.frame = undefined;
        preview.dispose();
        context.canvas.classList.remove('resizing');
        context.holdShownLayout(undefined);
        if (next) commit(next);
        else if (kind === 'resize') context.showLayout(gesture.saved.layout);
        updateResidentCompactLayouts(context);
      },
    });
    active = gesture;
    context.holdShownLayout(base);
    if (kind === 'resize') context.canvas.classList.add('resizing');
    gesture.frame = requestAnimationFrame(() => watch(gesture));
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
        (resident ? !available(context, event) : !pointerAvailable(context, event) || !!context.maximizedPanelId)
      )
        return;
      event.preventDefault();
      suppressClick = false;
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
          suppressClick = true;
        },
      });
      track({
        kind: 'drag',
        context,
        grab,
        preview,
        commit: result => {
          if (result.kind === 'tray') context.moveToTray(panelId);
          else if (resident) {
            context.showLayout(result.layout);
            context.commitLayout(result.layout);
          } else context.placeInLayout(panelId, result.layout);
        },
      });
    },
    startResize(context: PanelGestureContext, grab: PointerGrab, divider: Divider) {
      const { event } = grab;
      const layout = context.shownLayout;
      if (!available(context, event) || !layout) return;
      event.preventDefault();
      const preview = createResizePreview({
        event,
        canvas: context.canvas,
        layout,
        divider,
        showLayout: context.showLayout,
      });
      if (preview)
        track({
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
      const gesture = active;
      if (!gesture) return;
      if (!project) {
        gesture.cancel();
        return;
      }
      const saved = toSavedState(project);
      const invalidated =
        (saved.layoutKey !== gesture.saved.layoutKey && saved.layoutKey !== gesture.base) ||
        saved.residentPanelsKey !== gesture.saved.residentPanelsKey ||
        saved.ephemeralPanelsKey !== gesture.saved.ephemeralPanelsKey;
      gesture.saved = saved;
      if (invalidated) gesture.cancel();
    },
    cancelOnEscape(event: KeyboardEvent) {
      if (active && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      }
    },
    suppressClickAfterDrag(event: MouseEvent) {
      const target = event.target;
      if (
        suppressClick &&
        target instanceof Element &&
        (target.closest('.tray-card') || (target.closest('.panel-header') && !target.closest('button, [role="menu"]')))
      ) {
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
