import { Axis, type Layout } from './layout';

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
