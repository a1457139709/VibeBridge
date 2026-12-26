import { type Layout, Axis } from '../../shared/model';
import { buildLayoutBoxes, type Divider } from '../../shared/layout';
import { measurePanelMinimumSize } from './panel-measurement';
import { requireElement, requireValue } from '../common/required';

export function createResizePreview({
  event,
  canvas,
  layout,
  divider,
  showLayout,
}: {
  event: PointerEvent;
  canvas: HTMLElement;
  layout: Layout;
  divider: Divider;
  showLayout(layout: Layout): void;
}) {
  const layoutBoxes = buildLayoutBoxes(layout);
  const bounds = canvas.getBoundingClientRect();
  const originalLayout = structuredClone(layout);
  let nextLayout = originalLayout;
  let node = originalLayout;
  for (const part of divider.path) {
    if ('panel' in node) return;
    node = node[part];
  }
  if ('panel' in node) return;
  const originalRatio = node.ratio;
  const dimension = divider.axis === Axis.row ? bounds.width : bounds.height;
  const start = divider.axis === Axis.row ? event.clientX : event.clientY;
  const listLeafPanelIds = (branch: Layout): string[] =>
    'panel' in branch ? [branch.panel] : [...listLeafPanelIds(branch.first), ...listLeafPanelIds(branch.second)];
  const measureMinimumRatio = (id: string, share: number) => {
    const box = requireValue(layoutBoxes.boxesByPanelId.get(id), `panel ${id} in the layout`);
    const slot = requireElement(canvas, `[data-panel-id="${id}"]`);
    const panel = requireElement(slot, '.panel-frame');
    const slotStyle = getComputedStyle(slot);
    const minimum = measurePanelMinimumSize(panel);
    const row = divider.axis === Axis.row;
    const chrome = row
      ? parseFloat(slotStyle.paddingLeft) + parseFloat(slotStyle.paddingRight)
      : parseFloat(slotStyle.paddingTop) + parseFloat(slotStyle.paddingBottom);
    const current = (row ? box.width : box.height) * dimension;
    return ((row ? minimum.width : minimum.height) + chrome) / (current / share);
  };
  const firstMinimum = Math.max(...listLeafPanelIds(node.first).map(id => measureMinimumRatio(id, originalRatio)));
  const secondMaximum =
    1 - Math.max(...listLeafPanelIds(node.second).map(id => measureMinimumRatio(id, 1 - originalRatio)));
  let lower = Math.min(originalRatio, firstMinimum),
    upper = Math.max(originalRatio, secondMaximum);

  const move = (pointer: globalThis.PointerEvent) => {
    const candidate = structuredClone(originalLayout);
    let node = candidate;
    for (const part of divider.path) {
      if ('panel' in node) return;
      node = node[part];
    }
    if ('panel' in node) return;
    const box = divider.box;
    const delta = (divider.axis === Axis.row ? pointer.clientX : pointer.clientY) - start;
    const ratio = originalRatio + delta / (dimension * (divider.axis === Axis.row ? box.width : box.height));
    node.ratio = lower <= upper ? Math.max(lower, Math.min(upper, ratio)) : originalRatio;
    lower = Math.max(lower, Math.min(node.ratio, firstMinimum));
    upper = Math.min(upper, Math.max(node.ratio, secondMaximum));
    nextLayout = candidate;
    showLayout(nextLayout);
  };
  return {
    move,
    finishMove(release: PointerEvent) {
      move(release);
      return nextLayout;
    },
    dispose() {},
  };
}
