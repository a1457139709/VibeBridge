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
import {
  directActionSchema,
  repositoryReferenceSchema,
  type DirectActionResult,
  type RepositoryChoices,
} from './forge/forge';
import { detailItemSchema, forgeListViewSchema, forgeSidebarPresenceSchema } from './forge/sidebar-data';

interface Reply<Result> {
  readonly expected: true;
  readonly result?: Result;
}
const reply = <Result>(): Reply<Result> => ({ expected: true });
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

const declarations = {
  fetchSnapshot: { arguments: z.tuple([]), reply: reply<Snapshot>() },
  createProject: { arguments: z.tuple([projectDraftSchema]), reply: reply<ProjectCreation>() },
  editProject: { arguments: z.tuple([id, projectEditRequestSchema]), reply: reply<ProjectEditResult>() },
  deleteProject: { arguments: z.tuple([id]), reply: reply<void>() },
  inspectDirectory: { arguments: z.tuple([z.string()]), reply: reply<DirectoryInspection>() },
  fetchRepositoryChoices: { arguments: z.tuple([id, z.string()]), reply: reply<RepositoryChoices>() },
  bindRepository: { arguments: z.tuple([id, repositoryReferenceSchema]), reply: reply<void>() },
  unbindRepository: { arguments: z.tuple([id]), reply: reply<void>() },
  showForgeList: { arguments: z.tuple([id, forgeListViewSchema]), reply: reply<void>() },
  reportForgeSidebarPresence: { arguments: z.tuple([forgeSidebarPresenceSchema]), reply: reply<void>() },
  loadMoreForgeList: { arguments: z.tuple([id]), reply: reply<void>() },
  showForgeItems: { arguments: z.tuple([id, itemNumbersSchema]), reply: reply<void>() },
  refreshForgeList: { arguments: z.tuple([id]), reply: reply<void>() },
  showRepositoryChoices: { arguments: z.tuple([id]), reply: reply<void>() },
  showForgeDetail: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: reply<void>() },
  reportForgeRowResting: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: reply<void>() },
  reportForgeItemChanged: { arguments: z.tuple([id, detailItemSchema]), reply: reply<void>() },
  performDirectAction: { arguments: z.tuple([id, directActionSchema]), reply: reply<DirectActionResult>() },
  dispatch: {
    arguments: z.tuple([id, dispatchRequestSchema]),
    reply: reply<{ method: DispatchMethod; panelId: string }>(),
  },
  chooseDirectory: { arguments: z.tuple([]), reply: reply<string | null>() },
  activateProject: { arguments: z.tuple([id]), reply: reply<void>() },
  addPanel: { arguments: z.tuple([id, panelTypeSchema]), reply: reply<PanelCreation>() },
  closePanel: { arguments: z.tuple([id, id]), reply: reply<void>() },
  placeInLayout: { arguments: z.tuple([id, panelPlacementSchema]), reply: reply<void>() },
  moveToTray: { arguments: z.tuple([id, id]), reply: reply<void>() },
  saveLayout: { arguments: z.tuple([id, layoutSchema.nullable()]), reply: reply<void>() },
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: reply<void>() },
  saveSettings: { arguments: z.tuple([settingsPatchSchema]), reply: reply<SettingsSaveResult>() },
  checkCommand: { arguments: z.tuple([z.string()]), reply: reply<CommandCheck>() },
  sendInput: { arguments: z.tuple([id, z.string()]), reply: reply<void>() },
  resizeRun: { arguments: z.tuple([id, terminalSizeSchema]), reply: reply<void>() },
  acknowledgeOutput: { arguments: z.tuple([id, z.number()]), reply: noReply },
  reportRendererReady: { arguments: z.tuple([]), reply: reply<void>() },
  quit: { arguments: z.tuple([]), reply: reply<void>() },
};
type Declarations = typeof declarations;
export type DesktopRequest = keyof Declarations;
export type RepliedRequest = {
  [R in DesktopRequest]: Declarations[R]['reply'] extends Reply<unknown> ? R : never;
}[DesktopRequest];
export type DesktopArguments<R extends DesktopRequest> = z.output<Declarations[R]['arguments']>;
export type DesktopReply<R extends RepliedRequest> =
  Declarations[R]['reply'] extends Reply<infer Result> ? Result : never;
export type DesktopAPI = {
  [R in DesktopRequest]: (...args: DesktopArguments<R>) => R extends RepliedRequest ? Promise<DesktopReply<R>> : void;
} & {
  subscribe(listener: (event: WorkbenchEvent) => void): () => void;
};
export const desktopRequests: {
  [R in DesktopRequest]: { arguments: z.ZodType<DesktopArguments<R>>; reply: Declarations[R]['reply'] };
} = declarations;
const isDesktopRequest = (key: string): key is DesktopRequest => Object.hasOwn(declarations, key);
export const isRepliedRequest = (request: DesktopRequest): request is RepliedRequest =>
  desktopRequests[request].reply.expected;
export const desktopRequestNames = Object.keys(declarations).filter(isDesktopRequest);
export const repliedRequestNames = desktopRequestNames.filter(isRepliedRequest);
export const desktopChannel = (request: DesktopRequest) => `workbench:${request}`;
export const workbenchEventChannel = 'workbench:event';
declare global {
  interface Window {
    workbench: DesktopAPI;
  }
}
