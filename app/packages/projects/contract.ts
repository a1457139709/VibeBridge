import { z } from 'zod';
import { encodeMessage, encodeReference, type MessageReference } from '../localization/messages';
import { layoutSchema, type Layout } from '../layout/contract';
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

export type ProjectNameProblem = { kind: 'required' } | { kind: 'controls' };

export function hasControlCharacters(name: string): boolean {
  return /[\p{Cc}\u2028\u2029]/u.test(name);
}

export function findProjectNameProblem(name: string): ProjectNameProblem | null {
  if (hasControlCharacters(name)) return { kind: 'controls' };
  return name.trim() ? null : { kind: 'required' };
}

export function toProjectNameMessage(problem: ProjectNameProblem): MessageReference {
  switch (problem.kind) {
    case 'required':
      return { id: 'nameRequired' };
    case 'controls':
      return { id: 'nameControls' };
  }
}

export function validateProjectName(name: string): void {
  const problem = findProjectNameProblem(name);
  if (problem) throw new Error(encodeReference(toProjectNameMessage(problem)));
}

export function toProjectName(directory: string): string {
  const leaf = directory.replace(/\/+$/, '').split('/').at(-1) ?? '';
  return leaf
    .replace(/\r\n|[\r\n\t\u0085\u2028\u2029]/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
}

export type DirectoryProblem =
  | { kind: 'missing' }
  | { kind: 'notDirectory' }
  | { kind: 'duplicate'; projectId: string; projectName: string };
export type DirectoryInspection =
  | { ok: true; directory: string; name: string }
  | { ok: false; problem: DirectoryProblem };

export type DirectoryCheckProblem = DirectoryProblem | { kind: 'checkFailed' };
export type DirectoryFieldProblem = DirectoryCheckProblem | { kind: 'required' };

export function toDirectoryProblemMessage(problem: DirectoryFieldProblem, form: 'create' | 'edit'): MessageReference {
  switch (problem.kind) {
    case 'required':
      return { id: 'directoryRequired' };
    case 'missing':
    case 'notDirectory':
    case 'checkFailed':
      return { id: 'directoryInvalid' };
    case 'duplicate':
      return { id: form === 'create' ? 'duplicateCreate' : 'duplicateEdit', values: { name: problem.projectName } };
  }
}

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
