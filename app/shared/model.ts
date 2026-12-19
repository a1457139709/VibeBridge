import { z } from 'zod';
import { encodeMessage } from '../packages/localization/messages';
import type { Language } from '../packages/localization/localization';
import type { Shortcuts } from '../packages/shortcuts/contract';
import type { Layout } from '../packages/layout/contract';
import { validateProjectName } from './project-name';
import type { SettingsByWorkflow } from './settings/workflows';
import type { AppearanceSettings } from './settings/appearance';
import type { Run } from '../packages/runs/contract';
import {
  buildPanelTypeRecord,
  panelTypes,
  type LaunchCommand,
  type LaunchResult,
  type PanelType,
} from '../packages/panel-types/contract';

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
export const themeSchema = z.enum(['system', 'dark', 'light']);
export type Theme = z.infer<typeof themeSchema>;
export const Theme = themeSchema.enum;
export interface Settings extends AppearanceSettings {
  language: Language;
  launchCommands: Record<PanelType, LaunchCommand>;
  shortcuts: Shortcuts;
  workflows: SettingsByWorkflow;
}
export interface ProjectCreation {
  project: Project;
  launches: LaunchResult<Run>[];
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
  launches: LaunchResult<Run>[];
  error?: string;
}
export interface PanelPlacement {
  panelId: string;
  layout: Layout;
}
export interface PanelCreation {
  panel: Panel;
  launch: LaunchResult<Run>;
}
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
