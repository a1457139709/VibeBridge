import { z } from 'zod';
import { encodeMessage } from '../localization/messages';
import { catchWhenReading } from '../kit/catch-when-reading';

export const axisSchema = z.enum(['row', 'column']);
export type Axis = z.infer<typeof axisSchema>;
export const Axis = axisSchema.enum;
export type Layout = { panel: string } | { axis: Axis; ratio: number; first: Layout; second: Layout };
export const defaultLayoutSchema = z.enum(['auto', ...axisSchema.options]);
export type DefaultLayout = z.infer<typeof defaultLayoutSchema>;
export const DefaultLayout = defaultLayoutSchema.enum;

export interface LayoutSettings {
  defaultLayout: DefaultLayout;
}
export const buildDefaultLayoutSettings = (): LayoutSettings => ({ defaultLayout: DefaultLayout.auto });
export const buildLayoutSettingsSchemaShape = (reading: boolean) =>
  ({
    defaultLayout: catchWhenReading(
      reading,
      z.enum(defaultLayoutSchema.options, { error: encodeMessage('layoutPreferenceInvalid') }),
      buildDefaultLayoutSettings().defaultLayout,
    ),
  }) satisfies Record<keyof LayoutSettings, z.ZodType>;
export const layoutSettingsPatchShape = {
  defaultLayout: defaultLayoutSchema.exactOptional(),
} satisfies Record<keyof LayoutSettings, z.ZodType>;

export function arrangePanels(ids: string[], preference: DefaultLayout = 'auto'): Layout | null {
  return ids.length ? arrangeNonEmptyPanels(ids, preference) : null;
}

function arrangeNonEmptyPanels(ids: string[], preference: DefaultLayout = 'auto'): Layout {
  if (ids.length === 1) return { panel: ids[0] };
  if (preference !== 'auto')
    return {
      axis: preference,
      ratio: 1 / ids.length,
      first: { panel: ids[0] },
      second: arrangeNonEmptyPanels(ids.slice(1), preference),
    };
  if (ids.length === 3)
    return {
      axis: 'column',
      ratio: 0.58,
      first: { panel: ids[0] },
      second: { axis: 'row', ratio: 0.5, first: { panel: ids[1] }, second: { panel: ids[2] } },
    };
  const half = Math.ceil(ids.length / 2);
  return {
    axis: ids.length > 2 ? 'column' : 'row',
    ratio: half / ids.length,
    first: arrangeNonEmptyPanels(ids.slice(0, half)),
    second: arrangeNonEmptyPanels(ids.slice(half)),
  };
}

export function removePanelFromLayout(layout: Layout | null, panelId: string): Layout | null {
  if (!layout) return null;
  if ('panel' in layout) return layout.panel === panelId ? null : layout;
  const first = removePanelFromLayout(layout.first, panelId),
    second = removePanelFromLayout(layout.second, panelId);
  return first && second ? { ...layout, first, second } : (first ?? second);
}

const layoutNodeSchema: z.ZodType<Layout> = z.lazy(() =>
  z.union([
    z.strictObject({ panel: z.string() }),
    z.strictObject({
      axis: axisSchema,
      ratio: z.number().gt(0).lt(1),
      first: layoutNodeSchema,
      second: layoutNodeSchema,
    }),
  ]),
);
const measureLayoutDepth = (node: Layout): number =>
  'panel' in node ? 0 : 1 + Math.max(measureLayoutDepth(node.first), measureLayoutDepth(node.second));
const collectPanelIds = (node: Layout): string[] =>
  'panel' in node ? [node.panel] : [...collectPanelIds(node.first), ...collectPanelIds(node.second)];
export const layoutSchema = layoutNodeSchema.refine(layout => measureLayoutDepth(layout) <= 10);

export const listLayoutPanelIds = (layout: Layout | null): string[] => (layout ? collectPanelIds(layout) : []);

export function findPanelPath(layout: Layout | null, panelId: string): ('first' | 'second')[] | null {
  if (!layout) return null;
  if ('panel' in layout) return layout.panel === panelId ? [] : null;
  const first = findPanelPath(layout.first, panelId);
  if (first) return ['first', ...first];
  const second = findPanelPath(layout.second, panelId);
  return second && ['second', ...second];
}

export function parseLayoutStructure(value: unknown): Layout | null {
  const parsed = layoutSchema.nullable().safeParse(value);
  if (!parsed.success) throw new Error(encodeMessage('layoutInvalid'));
  return parsed.data;
}

export function parseLayout(value: unknown, panels: { id: string }[]): Layout | null {
  const layout = parseLayoutStructure(value);
  const ids = listLayoutPanelIds(layout);
  if (ids.length !== panels.length || new Set(ids).size !== ids.length || panels.some(p => !ids.includes(p.id)))
    throw new Error(encodeMessage('layoutMismatch'));
  return layout;
}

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
