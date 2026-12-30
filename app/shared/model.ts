import { z } from 'zod';
import { encodeMessage, type MessageId } from './messages';
import type { Shortcuts } from './settings/shortcuts';
import { validateProjectName } from './project-name';
import type { ProcessingState } from '#packages/agent-status/processing-state';
import type { SettingsProblem } from './settings/settings-problem';
import type { SettingsByWorkflow } from '#packages/dispatch/workflows';
import type { DispatchRecordView } from '#packages/dispatch/protocol';
import type { ForgeCapabilities, ForgePresentation, RepositoryReference } from '#packages/forge/domain';
import type { ForgeSidebarEvent } from '#packages/forge-sidebar/protocol';
import { buildPanelTypeRecord, panelTypes, type PanelType } from './panel-types';

export interface ProjectDraft {
  name: string;
  directory: string;
  panelCount: number;
  panelCountsByType: Record<PanelType, number>;
}
export const buildDefaultProjectDraft = (): ProjectDraft => ({
  name: '',
  directory: '',
  panelCount: 3,
  panelCountsByType: buildPanelTypeRecord(() => 0),
});
export interface Panel {
  id: string;
  type: PanelType;
}
export const axisSchema = z.enum(['row', 'column']);
export type Axis = z.infer<typeof axisSchema>;
export const Axis = axisSchema.enum;
export type Layout = { panel: string } | { axis: Axis; ratio: number; first: Layout; second: Layout };
export interface Project {
  id: string;
  name: string;
  directory: string;
  residentPanels: Panel[];
  layout: Layout | null;
}
export type LaunchCommand = {
  command: string;
  args: string[];
};
export const defaultLayoutSchema = z.enum(['auto', ...axisSchema.options]);
export type DefaultLayout = z.infer<typeof defaultLayoutSchema>;
export const DefaultLayout = defaultLayoutSchema.enum;
export const languageSchema = z.enum(['en', 'zh-CN']);
export type Language = z.infer<typeof languageSchema>;
export const Language = languageSchema.enum;
export const themeSchema = z.enum(['system', 'dark', 'light']);
export type Theme = z.infer<typeof themeSchema>;
export const Theme = themeSchema.enum;
export const coexistenceSchema = z.enum(['squeeze', 'overlay']);
export type Coexistence = z.infer<typeof coexistenceSchema>;
export const Coexistence = coexistenceSchema.enum;
export interface AppearanceSettings {
  theme: Theme;
  defaultLayout: DefaultLayout;
  sidebarCoexistence: Coexistence;
  detailCoexistence: Coexistence;
}
export interface Settings extends AppearanceSettings {
  language: Language;
  launchCommands: Record<PanelType, LaunchCommand>;
  shortcuts: Shortcuts;
  workflows: SettingsByWorkflow;
}
export type CommandCheck = { available: true; path: string } | { available: false; message: string };
export const runStateSchema = z.enum(['running', 'starting', 'failed', 'stopped']);
export type RunState = z.infer<typeof runStateSchema>;
export const RunState = runStateSchema.enum;
export interface Run {
  id: string;
  projectId: string;
  panelId: string;
  state: RunState;
  pid?: number | undefined;
  title?: string;
}
export const isLiveRun = (run?: Run) => run?.state === 'running' || run?.state === 'starting';
export type LaunchResult =
  | { outcome: 'started'; run: Run; panelType: PanelType }
  | { outcome: 'failed'; run: Run; panelType: PanelType }
  | { outcome: 'unconfirmed'; run: Run; panelType: PanelType; reason: string };
export type InputAcceptance = { kind: 'refused' } | { kind: 'accepted'; completionPromise: Promise<void> };
export interface ProjectCreation {
  project: Project;
  launches: LaunchResult[];
}
export interface ProjectEdit {
  name: string;
  directory: string;
}
export interface ProjectEditRequest {
  edit: ProjectEdit;
  restart: boolean;
}
export interface ProjectEditResult {
  project: Project;
  launches: LaunchResult[];
  error?: string;
}
export interface PanelPlacement {
  panelId: string;
  layout: Layout;
}
export const terminalSizeSchema = z.object({ cols: z.number(), rows: z.number() });
export type TerminalSize = z.infer<typeof terminalSizeSchema>;
export interface PanelCreation {
  panel: Panel;
  launch: LaunchResult;
}
export interface SidebarPreferences {
  visible: boolean;
  width: number;
}
export const sidebarPreferencesSchema = z.strictObject({ visible: z.boolean(), width: z.number() });
export const sidebars = {
  navigation: { defaults: { visible: true, width: 212 }, minWidth: 168, invalidMessageId: 'navigationInvalid' },
  forgeSidebar: { defaults: { visible: false, width: 380 }, minWidth: 300, invalidMessageId: 'forgeSidebarInvalid' },
} as const satisfies Record<Sidebar, { defaults: SidebarPreferences; minWidth: number; invalidMessageId: MessageId }>;
export const sidebarSchema = z.enum(['navigation', 'forgeSidebar']);
export type Sidebar = z.infer<typeof sidebarSchema>;
export const Sidebar = sidebarSchema.enum;
export type PanelView = Panel & { run?: Run; status?: ProcessingState | undefined };
export type ProjectView = Omit<Project, 'residentPanels'> & {
  residentPanels: PanelView[];
  ephemeralPanels: PanelView[];
  repository: RepositoryReference | null;
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
  dispatchRecords: DispatchRecordView[];
};
export interface Snapshot extends Record<Sidebar, SidebarPreferences> {
  projects: ProjectView[];
  activeProjectId: string | null;
  settings: Settings;
  settingsConflicts: SettingsProblem[];
  errors: string[];
}
export type TerminalEvent =
  | { kind: 'title'; runId: string; title: string }
  | { kind: 'output'; runId: string; data: string }
  | { kind: 'started'; run: Run }
  | { kind: 'stopping'; runId: string }
  | { kind: 'exit'; runId: string };
export type WorkbenchEvent =
  | Extract<TerminalEvent, { kind: 'started' | 'output' | 'exit' }>
  | { kind: 'snapshot'; snapshot: Snapshot }
  | { kind: 'error'; message: string }
  | ForgeSidebarEvent;
export type DirectoryProblem =
  | { kind: 'missing' }
  | { kind: 'notDirectory' }
  | { kind: 'duplicate'; projectId: string; projectName: string };
export type DirectoryInspection =
  | { ok: true; directory: string; name: string }
  | { ok: false; problem: DirectoryProblem };

export function listAssignedPanelTypes(draft: ProjectDraft): PanelType[] {
  return panelTypes.flatMap(type => Array.from({ length: draft.panelCountsByType[type] }, () => type));
}

export function validateProjectDraft(draft: ProjectDraft): void {
  validateProjectName(draft.name);
  if (!Number.isInteger(draft.panelCount) || draft.panelCount < 1 || draft.panelCount > 10)
    throw new Error(encodeMessage('windowCountInvalid'));
  if (
    panelTypes.some(
      type =>
        !Number.isInteger(draft.panelCountsByType[type]) ||
        draft.panelCountsByType[type] < 0 ||
        draft.panelCountsByType[type] > 10,
    ) ||
    panelTypes.reduce((sum, type) => sum + draft.panelCountsByType[type], 0) !== draft.panelCount
  )
    throw new Error(encodeMessage('assignmentInvalid'));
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

export const panelLimit = 10;
export const listProjectPanels = <P extends Panel>({
  residentPanels,
  ephemeralPanels,
}: {
  residentPanels: P[];
  ephemeralPanels: P[];
}) => [...residentPanels, ...ephemeralPanels];
export const isPanelLimitReached = (project: { residentPanels: Panel[]; ephemeralPanels: Panel[] }) =>
  listProjectPanels(project).length >= panelLimit;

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
