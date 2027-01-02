import { Axis, removePanelFromLayout, type Layout } from './layout';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Drop =
  | { kind: 'split'; panelId: string; side: Side }
  | { kind: 'swap'; panelId: string }
  | { kind: 'fill'; side: Side };

const fillRatio = 0.5;
const splitRatio = 0.5;
const buildSplitNode = (
  { side, ratio }: { side: Side; ratio: number },
  droppedNode: Layout,
  otherNode: Layout,
): Layout => {
  const axis = side === 'left' || side === 'right' ? Axis.row : Axis.column;
  return side === 'left' || side === 'top'
    ? { axis, ratio, first: droppedNode, second: otherNode }
    : { axis, ratio: 1 - ratio, first: otherNode, second: droppedNode };
};

export function dropPanelIntoLayout(layout: Layout | null, panelId: string, drop: Drop): Layout {
  if (drop.kind === 'swap' && layout) {
    const swapPartners = new Map([
      [panelId, drop.panelId],
      [drop.panelId, panelId],
    ]);
    const swapPanels = (node: Layout): Layout =>
      'panel' in node
        ? { panel: swapPartners.get(node.panel) ?? node.panel }
        : { ...node, first: swapPanels(node.first), second: swapPanels(node.second) };
    return swapPanels(layout);
  }
  const remainingLayout = removePanelFromLayout(layout, panelId);
  if (!remainingLayout) return { panel: panelId };
  if (drop.kind === 'fill')
    return buildSplitNode({ side: drop.side, ratio: fillRatio }, { panel: panelId }, remainingLayout);
  const splitDropTarget = (node: Layout): Layout => {
    if (!('panel' in node))
      return { ...node, first: splitDropTarget(node.first), second: splitDropTarget(node.second) };
    return drop.kind === 'split' && node.panel === drop.panelId
      ? buildSplitNode({ side: drop.side, ratio: splitRatio }, { panel: panelId }, node)
      : node;
  };
  return splitDropTarget(remainingLayout);
}
