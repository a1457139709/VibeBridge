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
  const panels = new Map<string, Box>(),
    dividers: Divider[] = [];
  const visit = (node: Layout, box: Box, path: Divider['path']) => {
    if ('panel' in node) {
      panels.set(node.panel, box);
      return;
    }
    dividers.push({ path, axis: node.axis, ratio: node.ratio, box });
    const { x, y, width, height } = box;
    const row = node.axis === Axis.row;
    visit(node.first, { x, y, width: row ? width * node.ratio : width, height: row ? height : height * node.ratio }, [
      ...path,
      'first',
    ]);
    visit(
      node.second,
      {
        x: row ? x + width * node.ratio : x,
        y: row ? y : y + height * node.ratio,
        width: row ? width * (1 - node.ratio) : width,
        height: row ? height : height * (1 - node.ratio),
      },
      [...path, 'second'],
    );
  };
  if (layout) visit(layout, { x: 0, y: 0, width: 1, height: 1 }, []);
  return { panels, dividers };
}

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Drop =
  | { kind: 'split'; panel: string; side: Side }
  | { kind: 'swap'; panel: string }
  | { kind: 'fill'; side: Side };

const fillRatio = 0.5;
const splitRatio = 0.5;
const buildSplitNode = ({ side, ratio }: { side: Side; ratio: number }, dropped: Layout, other: Layout): Layout => {
  const axis = side === 'left' || side === 'right' ? Axis.row : Axis.column;
  return side === 'left' || side === 'top'
    ? { axis, ratio, first: dropped, second: other }
    : { axis, ratio: 1 - ratio, first: other, second: dropped };
};

export function dropIntoLayout(layout: Layout | null, panel: string, drop: Drop): Layout {
  if (drop.kind === 'swap' && layout) {
    const swapPartners = new Map([
      [panel, drop.panel],
      [drop.panel, panel],
    ]);
    const swap = (node: Layout): Layout =>
      'panel' in node
        ? { panel: swapPartners.get(node.panel) ?? node.panel }
        : { ...node, first: swap(node.first), second: swap(node.second) };
    return swap(layout);
  }
  const rest = removePanelFromLayout(layout, panel);
  if (!rest) return { panel };
  if (drop.kind === 'fill') return buildSplitNode({ side: drop.side, ratio: fillRatio }, { panel }, rest);
  const split = (node: Layout): Layout => {
    if (!('panel' in node)) return { ...node, first: split(node.first), second: split(node.second) };
    return drop.kind === 'split' && node.panel === drop.panel
      ? buildSplitNode({ side: drop.side, ratio: splitRatio }, { panel }, node)
      : node;
  };
  return split(rest);
}
