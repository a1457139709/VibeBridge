import { removePanelFromLayout, type Layout, Axis } from './model';
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Divider {
  path: ('first' | 'second')[];
  axis: 'row' | 'column';
  ratio: number;
  box: Box;
}
export function buildLayoutBoxes(layout: Layout | null) {
  const boxesByPanelId = new Map<string, Box>(),
    dividers: Divider[] = [];
  const visitNode = (node: Layout, box: Box, path: Divider['path']) => {
    if ('panel' in node) {
      boxesByPanelId.set(node.panel, box);
      return;
    }
    dividers.push({ path, axis: node.axis, ratio: node.ratio, box });
    const { x, y, width, height } = box;
    const isRow = node.axis === Axis.row;
    visitNode(
      node.first,
      { x, y, width: isRow ? width * node.ratio : width, height: isRow ? height : height * node.ratio },
      [...path, 'first'],
    );
    visitNode(
      node.second,
      {
        x: isRow ? x + width * node.ratio : x,
        y: isRow ? y : y + height * node.ratio,
        width: isRow ? width * (1 - node.ratio) : width,
        height: isRow ? height : height * (1 - node.ratio),
      },
      [...path, 'second'],
    );
  };
  if (layout) visitNode(layout, { x: 0, y: 0, width: 1, height: 1 }, []);
  return { boxesByPanelId, dividers };
}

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
