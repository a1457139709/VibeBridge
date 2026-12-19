import { z } from 'zod';
import { encodeMessage, type MessageId } from '../packages/localization/messages';
import type { Language } from '../packages/localization/localization';
import type { Shortcuts } from '../packages/shortcuts/contract';
import type { Layout } from '../packages/layout/contract';
import { validateProjectName } from './project-name';
import type { SettingsByWorkflow } from './settings/workflows';
import type { AppearanceSettings } from './settings/appearance';
import { RunState } from '../packages/terminal/contract';
import { buildPanelTypeRecord, panelTypes, type PanelType } from './panel-types';

export interface ProjectDraft {
  name: string;
  directory: string;
  total: number;
  counts: Record<PanelType, number>;
}
export const buildDefaultProjectDraft = (): ProjectDraft => ({
  name: '',
  directory: '',
  total: 3,
  counts: buildPanelTypeRecord(() => 0),
});
export interface Panel {
  id: string;
  type: PanelType;
}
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
export const themeSchema = z.enum(['system', 'dark', 'light']);
export type Theme = z.infer<typeof themeSchema>;
export const Theme = themeSchema.enum;
export const coexistenceSchema = z.enum(['squeeze', 'overlay']);
export type Coexistence = z.infer<typeof coexistenceSchema>;
export const Coexistence = coexistenceSchema.enum;
export interface Settings extends AppearanceSettings {
  language: Language;
  launchCommands: Record<PanelType, LaunchCommand>;
  shortcuts: Shortcuts;
  workflows: SettingsByWorkflow;
}
export type CommandCheck = { available: true; path: string } | { available: false; message: string };
export interface Run {
  id: string;
  projectId: string;
  panelId: string;
  state: RunState;
  pid?: number | undefined;
  title?: string;
}
export const isLiveRun = (run?: Run) => run?.state === RunState.running || run?.state === RunState.starting;
export type LaunchResult =
  | { outcome: 'started'; run: Run; panelType: PanelType }
  | { outcome: 'failed'; run: Run; panelType: PanelType }
  | { outcome: 'unconfirmed'; run: Run; panelType: PanelType; reason: string };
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
  navigation: { defaults: { visible: true, width: 212 }, minWidth: 168, invalidMessage: 'navigationInvalid' },
  forgeSidebar: { defaults: { visible: false, width: 380 }, minWidth: 300, invalidMessage: 'forgeSidebarInvalid' },
} as const satisfies Record<Sidebar, { defaults: SidebarPreferences; minWidth: number; invalidMessage: MessageId }>;
export const sidebarSchema = z.enum(['navigation', 'forgeSidebar']);
export type Sidebar = z.infer<typeof sidebarSchema>;
export const Sidebar = sidebarSchema.enum;
export type TerminalEvent =
  | { kind: 'title'; runId: string; title: string }
  | { kind: 'output'; runId: string; data: string }
  | { kind: 'started'; run: Run }
  | { kind: 'stopping'; runId: string }
  | { kind: 'exit'; runId: string };
export type DirectoryProblem =
  | { kind: 'missing' }
  | { kind: 'notDirectory' }
  | { kind: 'duplicate'; projectId: string; projectName: string };
export type DirectoryInspection =
  | { ok: true; directory: string; name: string }
  | { ok: false; problem: DirectoryProblem };

export function listAssignedPanelTypes(draft: ProjectDraft): PanelType[] {
  return panelTypes.flatMap(type => Array.from({ length: draft.counts[type] }, () => type));
}

export function validateDraft(draft: ProjectDraft): void {
  validateProjectName(draft.name);
  if (!Number.isInteger(draft.total) || draft.total < 1 || draft.total > 10)
    throw new Error(encodeMessage('windowCountInvalid'));
  if (
    panelTypes.some(
      type => !Number.isInteger(draft.counts[type]) || draft.counts[type] < 0 || draft.counts[type] > 10,
    ) ||
    panelTypes.reduce((sum, type) => sum + draft.counts[type], 0) !== draft.total
  )
    throw new Error(encodeMessage('assignmentInvalid'));
}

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
