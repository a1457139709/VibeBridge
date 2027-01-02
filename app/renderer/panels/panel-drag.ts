import type { Panel } from '#packages/panels/domain';
import { type Layout, dropPanelIntoLayout, buildLayoutBoxes, type Drop, type Side } from '#packages/panels/layout';
import { Language, createLocalization } from '#packages/localization/index';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { requireElement, requireValue } from '../common/required';

const edgeBandPx = 24;
const sideNames = { top: 'sideTop', bottom: 'sideBottom', left: 'sideLeft', right: 'sideRight' } as const;

function cloneFrozenElement(element: HTMLElement) {
  const copy = element.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error('A panel copy is not an element');
  copy.inert = true;
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  copy.querySelectorAll('textarea, input').forEach(node => node.remove());
  const originals = element.querySelectorAll('canvas');
  copy
    .querySelectorAll('canvas')
    .forEach((canvas, index) => canvas.getContext('2d')?.drawImage(originals[index], 0, 0));
  const viewports = element.querySelectorAll<HTMLElement>('.xterm-viewport');
  copy.querySelectorAll<HTMLElement>('.xterm-viewport').forEach((viewport, index) => {
    viewport.scrollTop = viewports[index].scrollTop;
  });
  copy.style.height = '100%';
  copy.style.width = '100%';
  return copy;
}

const isInside = (box: DOMRect, x: number, y: number) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;
const chooseNearestEdge = (box: DOMRect, x: number, y: number): { side: Side; distance: number } =>
  (
    [
      { side: 'left', distance: x - box.left },
      { side: 'right', distance: box.right - x },
      { side: 'top', distance: y - box.top },
      { side: 'bottom', distance: box.bottom - y },
    ] as const
  ).reduce((best, edge) => (edge.distance < best.distance ? edge : best));

interface DropScene {
  canvas: DOMRect;
  residentBoxes: { id: string; box: DOMRect }[];
  source: string;
}

export function findDropAt({ canvas, residentBoxes, source }: DropScene, x: number, y: number): Drop | undefined {
  if (!isInside(canvas, x, y)) return;
  const edge = chooseNearestEdge(canvas, x, y);
  if (edge.distance < edgeBandPx) return { kind: 'fill', side: edge.side };
  const target = residentBoxes.find(({ box }) => isInside(box, x, y));
  if (!target || target.id === source) return;
  const { box } = target;
  const middle = (offset: number, size: number) => offset >= size / 3 && offset <= (size * 2) / 3;
  return middle(x - box.left, box.width) && middle(y - box.top, box.height)
    ? { kind: 'swap', panelId: target.id }
    : { kind: 'split', panelId: target.id, side: chooseNearestEdge(box, x, y).side };
}

export type DragResult = { kind: 'layout'; layout: Layout } | { kind: 'tray' };
type Target = Drop | { kind: 'tray' };

export function createDragPreview({
  event,
  canvas,
  source,
  element,
  residentPanels,
  layout,
  tray,
  onDragStart,
  language = Language.en,
}: {
  event: PointerEvent;
  canvas: HTMLElement;
  source: Panel;
  residentPanels: Panel[];
  layout: Layout | null;
  element: HTMLElement | undefined;
  tray?: HTMLElement | null;
  language?: Language;
  onDragStart(): void;
}) {
  const { t } = createLocalization(language);
  const originalLayout = structuredClone(layout);
  const area = canvas.getBoundingClientRect();
  const images = residentPanels.map(panel => {
    const slot = requireElement(canvas, `[data-panel-id="${panel.id}"]`);
    const element = requireElement(slot, '.panel-frame');
    return {
      panel,
      element,
      slot: slot.getBoundingClientRect(),
      box: element.getBoundingClientRect(),
      image: cloneFrozenElement(element),
    };
  });
  const resident = images.find(image => image.panel.id === source.id);
  const captureTrayImage = (element: HTMLElement) => ({
    panel: source,
    element,
    box: element.getBoundingClientRect(),
    image: cloneFrozenElement(element),
  });
  const dragged = resident ?? captureTrayImage(requireValue(element, 'the dragged tray panel element'));
  const typeName = panelTypeDefinitions[source.type].name;
  const trayArea = resident && tray ? tray.getBoundingClientRect() : undefined;
  const dropArea =
    trayArea?.height && trayArea.top > area.top && trayArea.top < area.bottom
      ? new DOMRect(area.x, area.y, area.width, trayArea.top - area.y)
      : area;
  const coveringSlots = resident
    ? []
    : [...canvas.querySelectorAll<HTMLElement>('.panel-slot')].filter(
        slot => !residentPanels.some(panel => panel.id === slot.dataset.panelId),
      );
  const offset = { x: event.clientX - dragged.box.x, y: event.clientY - dragged.box.y };
  let moving = false,
    drop: Target | undefined,
    next: DragResult | undefined;
  let ghost: HTMLDivElement | undefined, preview: HTMLDivElement | undefined, hiddenElement: HTMLElement | undefined;
  const createFigure = (
    className: string,
    label: string,
    box: { x: number; y: number; width: number; height: number },
  ) => {
    const element = document.createElement('div');
    element.className = className;
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', label);
    Object.assign(element.style, {
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    return element;
  };
  const createFramedFigure = (
    image: HTMLElement,
    { box, label, className }: { box: DOMRect; label: string; className: string },
  ) => {
    const wrapper = createFigure(className, label, box);
    wrapper.append(image);
    return wrapper;
  };
  const createOutline = (label: string, box: { x: number; y: number; width: number; height: number }) =>
    createFigure(`panel-drop-preview ${source.type}`, label, box);
  const toPlacedBox = (result: Layout) => {
    const box = requireValue(buildLayoutBoxes(result).boxesByPanelId.get(source.id), 'the dragged panel in the layout');
    return {
      x: area.x + box.x * area.width,
      y: area.y + box.y * area.height,
      width: box.width * area.width,
      height: box.height * area.height,
    };
  };
  const createSwapPreview = (target: string, result: Layout) => {
    const other = requireValue(
      images.find(image => image.panel.id === target),
      'the swap target panel',
    );
    const element = document.createElement('div');
    element.className = 'panel-swap-preview';
    element.setAttribute('role', 'img');
    element.setAttribute(
      'aria-label',
      t('swapPreview', { first: typeName, second: panelTypeDefinitions[other.panel.type].name }),
    );
    hiddenElement = other.element;
    hiddenElement.classList.add('panel-drag-hidden');
    element.append(
      resident
        ? createFramedFigure(cloneFrozenElement(other.image), {
            box: dragged.box,
            label: panelTypeDefinitions[other.panel.type].name,
            className: `panel-preview-image ${other.panel.type}`,
          })
        : createOutline(typeName, toPlacedBox(result)),
    );
    return element;
  };
  const createDropPreview = (drop: Exclude<Drop, { kind: 'swap' }>, result: Layout) => {
    let label: string;
    if (!originalLayout) label = t('wholePreview', { panelType: typeName });
    else if (drop.kind === 'fill') label = t('fillPreview', { panelType: typeName, side: t(sideNames[drop.side]) });
    else
      label = t('splitPreview', {
        panelType: typeName,
        side: t(sideNames[drop.side]),
        target:
          panelTypeDefinitions[
            requireValue(
              images.find(image => image.panel.id === drop.panelId),
              'the split target panel',
            ).panel.type
          ].name,
      });
    return createOutline(label, toPlacedBox(result));
  };
  const showTarget = (candidate?: Target) => {
    if (JSON.stringify(candidate) === JSON.stringify(drop)) return;
    hiddenElement?.classList.remove('panel-drag-hidden');
    hiddenElement = undefined;
    preview?.remove();
    preview = undefined;
    drop = candidate;
    next = undefined;
    if (!drop) return;
    if (drop.kind === 'tray') {
      next = { kind: 'tray' };
      preview = createOutline(t('trayPreview', { panelType: typeName }), requireValue(trayArea, 'the tray area'));
    } else {
      const result = dropPanelIntoLayout(originalLayout, source.id, drop);
      if (JSON.stringify(result) === JSON.stringify(originalLayout)) return;
      next = { kind: 'layout', layout: result };
      preview = drop.kind === 'swap' ? createSwapPreview(drop.panelId, result) : createDropPreview(drop, result);
    }
    document.body.append(preview);
  };
  const findTarget = (x: number, y: number): Target | undefined => {
    if (trayArea && isInside(trayArea, x, y)) return { kind: 'tray' };
    if (!originalLayout)
      return isInside(area, x, y) ? { kind: 'fill', side: chooseNearestEdge(area, x, y).side } : undefined;
    return findDropAt(
      {
        canvas: dropArea,
        residentBoxes: images.map(image => ({ id: image.panel.id, box: image.slot })),
        source: source.id,
      },
      x,
      y,
    );
  };
  const move = (pointer: PointerEvent) => {
    if (!moving && Math.hypot(pointer.clientX - event.clientX, pointer.clientY - event.clientY) < 5) return;
    if (!moving) {
      moving = true;
      onDragStart();
      canvas.classList.add('dragging');
      if (!resident) canvas.classList.add('placing');
      for (const slot of coveringSlots) slot.classList.add('panel-drag-hidden');
      dragged.element.classList.add('panel-drag-hidden');
      ghost = createFramedFigure(cloneFrozenElement(dragged.image), {
        box: dragged.box,
        label: t('draggingPanel', { panelType: typeName }),
        className: `panel-drag-image ${source.type}`,
      });
      document.body.append(ghost);
    }
    const image = requireValue(ghost, 'the drag image');
    image.style.left = `${pointer.clientX - offset.x}px`;
    image.style.top = `${pointer.clientY - offset.y}px`;
    showTarget(findTarget(pointer.clientX, pointer.clientY));
  };
  return {
    move,
    finishMove(release: PointerEvent): DragResult | undefined {
      move(release);
      return moving ? next : undefined;
    },
    dispose() {
      ghost?.remove();
      preview?.remove();
      canvas.classList.remove('dragging', 'placing');
      for (const element of [dragged.element, ...coveringSlots, ...images.map(image => image.element)])
        element.classList.remove('panel-drag-hidden');
    },
  };
}
