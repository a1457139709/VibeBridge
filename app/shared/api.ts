import { z } from 'zod';
import { buildReply, noReply, type RequestTable } from '../packages/kit/request-table';
import {
  sidebarPreferencesSchema,
  sidebarSchema,
  terminalSizeSchema,
  type DirectoryInspection,
  type PanelCreation,
  type ProjectCreation,
  type ProjectEditResult,
} from './model';
import { layoutSchema } from '../packages/layout/contract';
import type { Snapshot } from '../snapshot';
import { panelTypeSchema, type CommandCheck, type DispatchMethod } from '../packages/panel-types/contract';
import { settingsPatchSchema, type SettingsSaveResult } from './settings/settings';
import { dispatchRequestSchema } from './dispatch';
import {
  directActionSchema,
  repositoryReferenceSchema,
  type ForgeResult,
  type RepositoryChoices,
} from '../packages/forge/contract';
import { forgeListViewSchema, forgeSidebarPresenceSchema } from './forge/sidebar-data';
import { detailItemSchema } from '../packages/forge/contract';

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

export const unsplitRequests = {
  fetchSnapshot: { arguments: z.tuple([]), reply: buildReply<Snapshot>() },
  createProject: { arguments: z.tuple([projectDraftSchema]), reply: buildReply<ProjectCreation>() },
  editProject: { arguments: z.tuple([id, projectEditRequestSchema]), reply: buildReply<ProjectEditResult>() },
  deleteProject: { arguments: z.tuple([id]), reply: buildReply<void>() },
  inspectDirectory: { arguments: z.tuple([z.string()]), reply: buildReply<DirectoryInspection>() },
  fetchRepositoryChoices: {
    arguments: z.tuple([id, z.string()]),
    reply: buildReply<ForgeResult<RepositoryChoices>>(),
  },
  bindRepository: { arguments: z.tuple([id, repositoryReferenceSchema]), reply: buildReply<void>() },
  unbindRepository: { arguments: z.tuple([id]), reply: buildReply<void>() },
  showForgeList: { arguments: z.tuple([id, forgeListViewSchema]), reply: buildReply<void>() },
  reportForgeSidebarPresence: { arguments: z.tuple([forgeSidebarPresenceSchema]), reply: buildReply<void>() },
  loadMoreForgeList: { arguments: z.tuple([id]), reply: buildReply<void>() },
  showForgeItems: { arguments: z.tuple([id, itemNumbersSchema]), reply: buildReply<void>() },
  refreshForgeList: { arguments: z.tuple([id]), reply: buildReply<void>() },
  showRepositoryChoices: { arguments: z.tuple([id]), reply: buildReply<void>() },
  showForgeDetail: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: buildReply<void>() },
  reportForgeRowResting: { arguments: z.tuple([id, detailItemSchema.nullable()]), reply: buildReply<void>() },
  reportForgeItemChanged: { arguments: z.tuple([id, detailItemSchema]), reply: buildReply<void>() },
  performDirectAction: { arguments: z.tuple([id, directActionSchema]), reply: buildReply<ForgeResult<string>>() },
  dispatch: {
    arguments: z.tuple([id, dispatchRequestSchema]),
    reply: buildReply<{ method: DispatchMethod; panelId: string }>(),
  },
  chooseDirectory: { arguments: z.tuple([]), reply: buildReply<string | null>() },
  activateProject: { arguments: z.tuple([id]), reply: buildReply<void>() },
  addPanel: { arguments: z.tuple([id, panelTypeSchema]), reply: buildReply<PanelCreation>() },
  closePanel: { arguments: z.tuple([id, id]), reply: buildReply<void>() },
  placeInLayout: { arguments: z.tuple([id, panelPlacementSchema]), reply: buildReply<void>() },
  moveToTray: { arguments: z.tuple([id, id]), reply: buildReply<void>() },
  saveLayout: { arguments: z.tuple([id, layoutSchema.nullable()]), reply: buildReply<void>() },
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: buildReply<void>() },
  saveSettings: { arguments: z.tuple([settingsPatchSchema]), reply: buildReply<SettingsSaveResult>() },
  checkCommand: { arguments: z.tuple([z.string()]), reply: buildReply<CommandCheck>() },
  sendInput: { arguments: z.tuple([id, z.string()]), reply: buildReply<void>() },
  resizeRun: { arguments: z.tuple([id, terminalSizeSchema]), reply: buildReply<void>() },
  acknowledgeOutput: { arguments: z.tuple([id, z.number()]), reply: noReply },
  reportRendererReady: { arguments: z.tuple([]), reply: buildReply<void>() },
  quit: { arguments: z.tuple([]), reply: buildReply<void>() },
} satisfies RequestTable;
