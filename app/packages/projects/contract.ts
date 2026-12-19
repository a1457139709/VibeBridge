import { z } from 'zod';
import { encodeMessage } from '../localization/messages';
import { layoutSchema, type Layout } from '../layout/contract';
import { validateProjectName } from './lib/project-name';
import type { DirectoryInspection } from './lib/directory-problem';
import type { Run } from '../runs/contract';
import type { ForgeResult, RepositoryChoices } from '../forge/contract';
import { buildReply, type ClientOf, type RequestTable } from '../kit/request-table';
import {
  buildPanelTypeRecord,
  panelTypeSchema,
  panelTypes,
  type LaunchResult,
  type PanelType,
} from '../panel-types/contract';

export { validateProjectName } from './lib/project-name';
export {
  toDirectoryProblemMessage,
  type DirectoryCheckProblem,
  type DirectoryInspection,
  type DirectoryProblem,
} from './lib/directory-problem';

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

const id = z.string();
const projectDraftSchema = z.object({
  name: z.string(),
  directory: z.string(),
  total: z.number(),
  counts: z.record(panelTypeSchema, z.number()),
});
const projectEditRequestSchema = z.object({
  edit: z.object({ name: z.string(), directory: z.string() }),
  restart: z.boolean(),
});
const panelPlacementSchema = z.object({ panelId: id, layout: layoutSchema });

export const projectsRequests = {
  createProject: { arguments: z.tuple([projectDraftSchema]), reply: buildReply<ProjectCreation>() },
  editProject: { arguments: z.tuple([id, projectEditRequestSchema]), reply: buildReply<ProjectEditResult>() },
  deleteProject: { arguments: z.tuple([id]), reply: buildReply<void>() },
  inspectDirectory: { arguments: z.tuple([z.string()]), reply: buildReply<DirectoryInspection>() },
  chooseDirectory: { arguments: z.tuple([]), reply: buildReply<string | null>() },
  activateProject: { arguments: z.tuple([id]), reply: buildReply<void>() },
  addPanel: { arguments: z.tuple([id, panelTypeSchema]), reply: buildReply<PanelCreation>() },
  closePanel: { arguments: z.tuple([id, id]), reply: buildReply<void>() },
  placeInLayout: { arguments: z.tuple([id, panelPlacementSchema]), reply: buildReply<void>() },
  moveToTray: { arguments: z.tuple([id, id]), reply: buildReply<void>() },
  saveLayout: { arguments: z.tuple([id, layoutSchema.nullable()]), reply: buildReply<void>() },
} satisfies RequestTable;

interface RepositoryChoicesRequest {
  fetchRepositoryChoices(projectId: string, directory: string): Promise<ForgeResult<RepositoryChoices>>;
}
export type ProjectsClient = ClientOf<typeof projectsRequests> & RepositoryChoicesRequest;
