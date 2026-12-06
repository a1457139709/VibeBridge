import { z } from 'zod';
import type { DesktopAPI, DesktopRequest } from '../shared/api';
import { dispatchRequestSchema } from '../shared/dispatch';
import { directActionSchema, repositoryReferenceSchema } from '../shared/forge/forge';
import { detailItemSchema, forgeListViewSchema, forgeSidebarPresenceSchema } from '../shared/forge/sidebar-data';
import { layoutSchema, sidebarPreferencesSchema, sidebarSchema, terminalSizeSchema } from '../shared/model';
import { panelTypeSchema } from '../shared/panel-types';
import { settingsPatchSchema } from '../shared/settings/settings';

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

export const desktopRequestArguments: { [R in DesktopRequest]: z.ZodType<Parameters<DesktopAPI[R]>> } = {
  fetchSnapshot: z.tuple([]),
  createProject: z.tuple([projectDraftSchema]),
  editProject: z.tuple([id, projectEditRequestSchema]),
  deleteProject: z.tuple([id]),
  inspectDirectory: z.tuple([z.string()]),
  fetchRepositoryChoices: z.tuple([id, z.string()]),
  bindRepository: z.tuple([id, repositoryReferenceSchema]),
  unbindRepository: z.tuple([id]),
  showForgeList: z.tuple([id, forgeListViewSchema]),
  reportForgeSidebarPresence: z.tuple([forgeSidebarPresenceSchema]),
  loadMoreForgeList: z.tuple([id]),
  showForgeItems: z.tuple([id, itemNumbersSchema]),
  refreshForgeList: z.tuple([id]),
  showRepositoryChoices: z.tuple([id]),
  showForgeDetail: z.tuple([id, detailItemSchema.nullable()]),
  reportForgeRowResting: z.tuple([id, detailItemSchema.nullable()]),
  reportForgeItemChanged: z.tuple([id, detailItemSchema]),
  performDirectAction: z.tuple([id, directActionSchema]),
  dispatch: z.tuple([id, dispatchRequestSchema]),
  chooseDirectory: z.tuple([]),
  activateProject: z.tuple([id]),
  addPanel: z.tuple([id, panelTypeSchema]),
  closePanel: z.tuple([id, id]),
  placeInLayout: z.tuple([id, panelPlacementSchema]),
  moveToTray: z.tuple([id, id]),
  saveLayout: z.tuple([id, layoutSchema.nullable()]),
  saveSidebar: z.tuple([sidebarSchema, sidebarPreferencesSchema]),
  saveSettings: z.tuple([settingsPatchSchema]),
  checkCommand: z.tuple([z.string()]),
  sendInput: z.tuple([id, z.string()]),
  resizeRun: z.tuple([id, terminalSizeSchema]),
  acknowledgeOutput: z.tuple([id, z.number()]),
  reportRendererReady: z.tuple([]),
  quit: z.tuple([]),
};
