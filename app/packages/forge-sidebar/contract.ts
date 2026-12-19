import { z } from 'zod';
import { buildReply, type ClientOf, type RequestTable } from '../kit/request-table';
import type { PanelType } from '../panel-types/contract';
import type { Run } from '../runs/contract';
import type { ProcessingState } from '../agent-status/contract';
import type { DispatchRecordView } from '../dispatch/contract';
import {
  detailItemSchema,
  directActionSchema,
  listQuerySchema,
  repositoryReferenceSchema,
  type DetailItem,
  type ForgeCapabilities,
  type ForgePresentation,
  type RepositoryReference,
  type ForgeError,
  type ForgeResult,
  type IssueDetail,
  type ListFilter,
  type ListPage,
  type ListedIssue,
  type PullRequestDetail,
  type PullRequestSummary,
  type RepositoryChoices,
} from '../forge/contract';

export interface ForgeListItems {
  issues: ListedIssue;
  pullRequests: PullRequestSummary;
}
export const forgeListTabSchema = z.enum(['issues', 'pullRequests']);
export type ForgeListTab = z.infer<typeof forgeListTabSchema>;
export const ForgeListTab = forgeListTabSchema.enum;

export const forgeListViewSchema = z.object({
  tab: forgeListTabSchema,
  filter: listQuerySchema.shape.filter,
});
export type ForgeListView = z.infer<typeof forgeListViewSchema>;

export type FailedPage = Extract<ForgeResult<unknown>, { ok: false }>;
export type LoadedList<Item> = ListPage<Item> & { filter: ListFilter; fetchedAt: string };
export interface TabList<Item> {
  loaded: LoadedList<Item> | null;
  failed: FailedPage | null;
}
export type ForgeLists = { [T in ForgeListTab]: TabList<ForgeListItems[T]> } & { loading: boolean };

export type ShownRepositoryChoices = ForgeResult<RepositoryChoices> | null;

export const isSameItem = (a: DetailItem | null, b: DetailItem | null) =>
  a?.kind === b?.kind && a?.number === b?.number;
export type DetailResult = ForgeResult<IssueDetail> | ForgeResult<PullRequestDetail>;
type Detail = IssueDetail | PullRequestDetail;
export const isIssueDetail = (detail: Detail): detail is IssueDetail => !('changesUrl' in detail);
const findClosedAs = (item: ForgeListItems[ForgeListTab] | Detail) => ('closedAs' in item ? item.closedAs : null);
export const hasSameState = (row: ForgeListItems[ForgeListTab], detail: Detail) =>
  row.state === detail.state && findClosedAs(row) === findClosedAs(detail);
export interface ShownDetail {
  item: DetailItem;
  result: DetailResult;
  failed: ForgeError | null;
}

export type ForgeSidebarEvent =
  | { kind: 'forgeLists'; projectId: string; lists: ForgeLists }
  | { kind: 'repositoryChoices'; projectId: string; choices: ShownRepositoryChoices }
  | { kind: 'forgeDetail'; projectId: string; detail: ShownDetail };

export const forgeSidebarPresenceSchema = z.object({
  visible: z.boolean(),
  foreground: z.boolean(),
  projectId: z.string().min(1),
});
export type ForgeSidebarPresence = z.infer<typeof forgeSidebarPresenceSchema>;

export interface SidebarPanel {
  id: string;
  type: PanelType;
  run?: Run | undefined;
  status?: ProcessingState | undefined;
}
export interface SidebarProject {
  id: string;
  directory: string;
  residentPanels: SidebarPanel[];
  ephemeralPanels: SidebarPanel[];
  repository: RepositoryReference | null;
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
  dispatches: DispatchRecordView[];
}

const projectId = z.string();
export const forgeSidebarRequests = {
  fetchRepositoryChoices: {
    arguments: z.tuple([projectId, z.string()]),
    reply: buildReply<ForgeResult<RepositoryChoices>>(),
  },
  bindRepository: { arguments: z.tuple([projectId, repositoryReferenceSchema]), reply: buildReply<void>() },
  unbindRepository: { arguments: z.tuple([projectId]), reply: buildReply<void>() },
  showForgeList: { arguments: z.tuple([projectId, forgeListViewSchema]), reply: buildReply<void>() },
  reportForgeSidebarPresence: { arguments: z.tuple([forgeSidebarPresenceSchema]), reply: buildReply<void>() },
  loadMoreForgeList: { arguments: z.tuple([projectId]), reply: buildReply<void>() },
  showForgeItems: { arguments: z.tuple([projectId, z.array(z.number())]), reply: buildReply<void>() },
  refreshForgeList: { arguments: z.tuple([projectId]), reply: buildReply<void>() },
  showRepositoryChoices: { arguments: z.tuple([projectId]), reply: buildReply<void>() },
  showForgeDetail: { arguments: z.tuple([projectId, detailItemSchema.nullable()]), reply: buildReply<void>() },
  reportForgeRowResting: { arguments: z.tuple([projectId, detailItemSchema.nullable()]), reply: buildReply<void>() },
  reportForgeItemChanged: { arguments: z.tuple([projectId, detailItemSchema]), reply: buildReply<void>() },
  performDirectAction: {
    arguments: z.tuple([projectId, directActionSchema]),
    reply: buildReply<ForgeResult<string>>(),
  },
} satisfies RequestTable;
export type ForgeSidebarClient = ClientOf<typeof forgeSidebarRequests> & {
  subscribe(listener: (event: { kind: string }) => void): () => void;
};
