import { z } from 'zod';
import {
  layoutSchema,
  sidebarPreferencesSchema,
  sidebarSchema,
  terminalSizeSchema,
  type CommandCheck,
  type DirectoryInspection,
  type PanelCreation,
  type ProjectCreation,
  type ProjectEditResult,
  type Snapshot,
  type WorkbenchEvent,
} from './model';
import { panelTypeSchema } from './panel-types';
import { settingsPatchSchema, type SettingsSaveResult } from './settings/settings';
import { dispatchRequestSchema } from './dispatch';
import type { DispatchMethod } from './dispatch-method';
import { directActionSchema, repositoryReferenceSchema, type ForgeResult, type RepositoryChoices } from './forge/forge';
import { detailItemSchema, forgeListViewSchema, forgeSidebarPresenceSchema } from './forge/sidebar-data';

interface Reply<Result> {
  readonly expected: true;
  readonly result?: Result;
}
const expectReply = <Result>(): Reply<Result> => ({ expected: true });
const noReply = { expected: false } as const;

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
const itemNumbersSchema = z.array(z.number());

const requestDefinitions = {
  fetchSnapshot: { arguments: z.tuple([]), reply: expectReply<Snapshot>() },
  createProject: { arguments: z.tuple([projectDraftSchema]), reply: expectReply<ProjectCreation>() },
  editProject: { arguments: z.tuple([id, projectEditRequestSchema]), reply: expectReply<ProjectEditResult>() },
  deleteProject: { arguments: z.tuple([id]), reply: expectReply<void>() },
  inspectDirectory: { arguments: z.tuple([z.string()]), reply: expectReply<DirectoryInspection>() },
  fetchRepositoryChoices: {
    arguments: z.tuple([id, z.string()]),
    reply: expectReply<ForgeResult<RepositoryChoices>>(),
  },
  bindRepository: { arguments: z.tuple([id, repositoryReferenceSchema]), reply: expectReply<void>() },
  unbindRepository: { arguments: z.tuple([id]), reply: expectReply<void>() },
  showForgeList: { arguments: z.tuple([id, forgeListViewSchema]), reply: expectReply<void>() },
  reportForgeSidebarPresence: { arguments: z.tuple([forgeSidebarPresenceSchema]), reply: expectReply<void>() },
  loadMoreForgeList: { arguments: z.tuple([id]), reply: expectReply<void>() },
  showForgeItems: { arguments: z.tuple([id, itemNumbersSchema]), reply: expectReply<void>() },
  refreshForgeList: { arguments: z.tuple([id]), reply: expectReply<void>() },
  showRepositoryChoices: { arguments: z.tuple([id]), reply: expectReply<void>() },
  showForgeDetail: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: expectReply<void>() },
  reportForgeRowResting: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: expectReply<void>() },
  reportForgeItemChanged: { arguments: z.tuple([id, detailItemSchema]), reply: expectReply<void>() },
  performDirectAction: { arguments: z.tuple([id, directActionSchema]), reply: expectReply<ForgeResult<string>>() },
  dispatch: {
    arguments: z.tuple([id, dispatchRequestSchema]),
    reply: expectReply<{ method: DispatchMethod; panelId: string }>(),
  },
  chooseDirectory: { arguments: z.tuple([]), reply: expectReply<string | null>() },
  activateProject: { arguments: z.tuple([id]), reply: expectReply<void>() },
  addPanel: { arguments: z.tuple([id, panelTypeSchema]), reply: expectReply<PanelCreation>() },
  closePanel: { arguments: z.tuple([id, id]), reply: expectReply<void>() },
  placeInLayout: { arguments: z.tuple([id, panelPlacementSchema]), reply: expectReply<void>() },
  moveToTray: { arguments: z.tuple([id, id]), reply: expectReply<void>() },
  saveLayout: { arguments: z.tuple([id, layoutSchema.nullable()]), reply: expectReply<void>() },
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: expectReply<void>() },
  saveSettings: { arguments: z.tuple([settingsPatchSchema]), reply: expectReply<SettingsSaveResult>() },
  checkCommand: { arguments: z.tuple([z.string()]), reply: expectReply<CommandCheck>() },
  sendInput: { arguments: z.tuple([id, z.string()]), reply: expectReply<void>() },
  resizeRun: { arguments: z.tuple([id, terminalSizeSchema]), reply: expectReply<void>() },
  acknowledgeOutput: { arguments: z.tuple([id, z.number()]), reply: noReply },
  reportRendererReady: { arguments: z.tuple([]), reply: expectReply<void>() },
  quit: { arguments: z.tuple([]), reply: expectReply<void>() },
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
