import { z } from 'zod';
import { buildReply, type RequestTable } from '../packages/kit/request-table';
import type { Snapshot } from '../snapshot';
import {
  directActionSchema,
  repositoryReferenceSchema,
  type ForgeResult,
  type RepositoryChoices,
} from '../packages/forge/contract';
import { forgeListViewSchema, forgeSidebarPresenceSchema } from './forge/sidebar-data';
import { detailItemSchema } from '../packages/forge/contract';

const id = z.string();
const itemNumbersSchema = z.array(z.number());

export const unsplitRequests = {
  fetchSnapshot: { arguments: z.tuple([]), reply: buildReply<Snapshot>() },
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
  reportRendererReady: { arguments: z.tuple([]), reply: buildReply<void>() },
  quit: { arguments: z.tuple([]), reply: buildReply<void>() },
} satisfies RequestTable;
