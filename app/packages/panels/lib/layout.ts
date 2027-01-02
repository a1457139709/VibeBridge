import { z } from 'zod';
import { encodeMessage } from '#packages/localization/messages';
import type { Panel } from './panel';

export const axisSchema = z.enum(['row', 'column']);
export type Axis = z.infer<typeof axisSchema>;
export const Axis = axisSchema.enum;
export type Layout = { panel: string } | { axis: Axis; ratio: number; first: Layout; second: Layout };
export const defaultLayoutSchema = z.enum(['auto', ...axisSchema.options]);
export type DefaultLayout = z.infer<typeof defaultLayoutSchema>;
export const DefaultLayout = defaultLayoutSchema.enum;
export interface PanelPlacement {
  panelId: string;
  layout: Layout;
}

export function arrangePanels(panelIds: string[], preference: DefaultLayout = 'auto'): Layout | null {
  return panelIds.length ? arrangeNonEmptyPanels(panelIds, preference) : null;
}

function arrangeNonEmptyPanels(panelIds: string[], preference: DefaultLayout = 'auto'): Layout {
  if (panelIds.length === 1) return { panel: panelIds[0] };
  if (preference !== 'auto')
    return {
      axis: preference,
      ratio: 1 / panelIds.length,
      first: { panel: panelIds[0] },
      second: arrangeNonEmptyPanels(panelIds.slice(1), preference),
    };
  if (panelIds.length === 3)
    return {
      axis: 'column',
      ratio: 0.58,
      first: { panel: panelIds[0] },
      second: { axis: 'row', ratio: 0.5, first: { panel: panelIds[1] }, second: { panel: panelIds[2] } },
    };
  const half = Math.ceil(panelIds.length / 2);
  return {
    axis: panelIds.length > 2 ? 'column' : 'row',
    ratio: half / panelIds.length,
    first: arrangeNonEmptyPanels(panelIds.slice(0, half)),
    second: arrangeNonEmptyPanels(panelIds.slice(half)),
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

export function parseLayout(value: unknown, panels: Panel[]): Layout | null {
  const layout = parseLayoutStructure(value);
  const panelIds = listLayoutPanelIds(layout);
  if (
    panelIds.length !== panels.length ||
    new Set(panelIds).size !== panelIds.length ||
    panels.some(p => !panelIds.includes(p.id))
  )
    throw new Error(encodeMessage('layoutMismatch'));
  return layout;
}
