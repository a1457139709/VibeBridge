import { z } from 'zod';
import { layoutSchema } from '#packages/panels/layout';
import type { DirectoryInspection } from '#packages/projects/index';
import type { PanelCreation } from '#packages/panels/domain';
import type { ProjectCreation, ProjectEditResult } from './project';
import type { Snapshot, WorkbenchEvent } from './snapshot';
import { panelTypeSchema } from '#packages/panel-types/index';
import { terminalSizeSchema, type CommandCheck } from '#packages/runs/domain';
import { settingsPatchSchema, type SettingsSaveResult } from '#packages/settings/domain';
import { sidebarPreferencesSchema, sidebarSchema } from '#packages/sidebars/domain';
import { dispatchRequestSchema, type DispatchResult } from '#packages/dispatch/domain';
import {
  directActionSchema,
  repositoryReferenceSchema,
  type ForgeResult,
  type RepositoryChoices,
} from '#packages/forge/domain';
import { detailItemSchema, forgeListViewSchema, forgeSidebarPresenceSchema } from '#packages/forge-sidebar/protocol';

interface Reply<Result> {
  readonly expected: true;
  readonly result?: Result;
}
const buildReply = <Result>(): Reply<Result> => ({ expected: true });
const noReply = { expected: false } as const;

const idSchema = z.string();
const projectDraftSchema = z.object({
  name: z.string(),
  directory: z.string(),
  panelCount: z.number(),
  panelCountsByType: z.record(panelTypeSchema, z.number()),
});
const projectEditRequestSchema = z.object({
  edit: z.object({ name: z.string(), directory: z.string() }),
  restart: z.boolean(),
});
const panelPlacementSchema = z.object({ panelId: idSchema, layout: layoutSchema });
const itemNumbersSchema = z.array(z.number());

const requestDefinitions = {
  fetchSnapshot: { arguments: z.tuple([]), reply: buildReply<Snapshot>() },
  createProject: { arguments: z.tuple([projectDraftSchema]), reply: buildReply<ProjectCreation>() },
  editProject: { arguments: z.tuple([idSchema, projectEditRequestSchema]), reply: buildReply<ProjectEditResult>() },
  deleteProject: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  inspectDirectory: { arguments: z.tuple([z.string()]), reply: buildReply<DirectoryInspection>() },
  fetchRepositoryChoices: {
    arguments: z.tuple([idSchema, z.string()]),
    reply: buildReply<ForgeResult<RepositoryChoices>>(),
  },
  bindRepository: { arguments: z.tuple([idSchema, repositoryReferenceSchema]), reply: buildReply<void>() },
  unbindRepository: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  showForgeList: { arguments: z.tuple([idSchema, forgeListViewSchema]), reply: buildReply<void>() },
  reportForgeSidebarPresence: { arguments: z.tuple([forgeSidebarPresenceSchema]), reply: buildReply<void>() },
  loadMoreForgeList: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  showForgeItems: { arguments: z.tuple([idSchema, itemNumbersSchema]), reply: buildReply<void>() },
  refreshForgeList: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  showRepositoryChoices: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  showForgeDetail: { arguments: z.tuple([idSchema, detailItemSchema.nullable()]), reply: buildReply<void>() },
  reportForgeRowResting: { arguments: z.tuple([idSchema, detailItemSchema.nullable()]), reply: buildReply<void>() },
  performDirectAction: { arguments: z.tuple([idSchema, directActionSchema]), reply: buildReply<ForgeResult<string>>() },
  dispatchIssue: { arguments: z.tuple([idSchema, dispatchRequestSchema]), reply: buildReply<DispatchResult>() },
  chooseDirectory: { arguments: z.tuple([]), reply: buildReply<string | null>() },
  activateProject: { arguments: z.tuple([idSchema]), reply: buildReply<void>() },
  addPanel: { arguments: z.tuple([idSchema, panelTypeSchema]), reply: buildReply<PanelCreation>() },
  closePanel: { arguments: z.tuple([idSchema, idSchema]), reply: buildReply<void>() },
  placePanelInLayout: { arguments: z.tuple([idSchema, panelPlacementSchema]), reply: buildReply<void>() },
  movePanelToTray: { arguments: z.tuple([idSchema, idSchema]), reply: buildReply<void>() },
  saveLayout: { arguments: z.tuple([idSchema, layoutSchema.nullable()]), reply: buildReply<void>() },
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: buildReply<void>() },
  saveSettings: { arguments: z.tuple([settingsPatchSchema]), reply: buildReply<SettingsSaveResult>() },
  checkCommand: { arguments: z.tuple([z.string()]), reply: buildReply<CommandCheck>() },
  sendInput: { arguments: z.tuple([idSchema, z.string()]), reply: buildReply<void>() },
  resizeRun: { arguments: z.tuple([idSchema, terminalSizeSchema]), reply: buildReply<void>() },
  acknowledgeOutput: { arguments: z.tuple([idSchema, z.number()]), reply: noReply },
  reportRendererReady: { arguments: z.tuple([]), reply: buildReply<void>() },
  quit: { arguments: z.tuple([]), reply: buildReply<void>() },
};
type RequestDefinitions = typeof requestDefinitions;
export type DesktopRequest = keyof RequestDefinitions;
export type RepliedRequest = {
  [R in DesktopRequest]: RequestDefinitions[R]['reply'] extends Reply<unknown> ? R : never;
}[DesktopRequest];
export type DesktopArguments<R extends DesktopRequest> = z.output<RequestDefinitions[R]['arguments']>;
export type DesktopReply<R extends RepliedRequest> =
  RequestDefinitions[R]['reply'] extends Reply<infer Result> ? Result : never;
export type DesktopAPI = {
  [R in DesktopRequest]: (...args: DesktopArguments<R>) => R extends RepliedRequest ? Promise<DesktopReply<R>> : void;
} & {
  subscribe(listener: (event: WorkbenchEvent) => void): () => void;
};
export const desktopRequests: {
  [R in DesktopRequest]: { arguments: z.ZodType<DesktopArguments<R>>; reply: RequestDefinitions[R]['reply'] };
} = requestDefinitions;
const isDesktopRequest = (key: string): key is DesktopRequest => Object.hasOwn(requestDefinitions, key);
export const isRepliedRequest = (request: DesktopRequest): request is RepliedRequest =>
  desktopRequests[request].reply.expected;
export const desktopRequestNames = Object.keys(requestDefinitions).filter(isDesktopRequest);
export const repliedRequestNames = desktopRequestNames.filter(isRepliedRequest);
export const toDesktopChannel = (request: DesktopRequest) => `workbench:${request}`;
export const workbenchEventChannel = 'workbench:event';
declare global {
  interface Window {
    workbench: DesktopAPI;
  }
}
