import { z } from 'zod';
import {
  itemNumberSchema,
  listQuerySchema,
  type ForgeError,
  type ForgeResult,
  type IssueDetail,
  type ListFilter,
  type ListPage,
  type ListedIssue,
  type PullRequestDetail,
  type PullRequestSummary,
  type RepositoryChoices,
} from '#packages/forge/domain';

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
  loadedList: LoadedList<Item> | null;
  failedPage: FailedPage | null;
}
export type ForgeLists = { [T in ForgeListTab]: TabList<ForgeListItems[T]> } & { loading: boolean };

export type ShownRepositoryChoices = ForgeResult<RepositoryChoices> | null;

export const detailItemKindSchema = z.enum(['issue', 'pullRequest']);
export type DetailItemKind = z.infer<typeof detailItemKindSchema>;
export const DetailItemKind = detailItemKindSchema.enum;
export const detailItemSchema = z.object({ kind: detailItemKindSchema, number: itemNumberSchema });
export type DetailItem = z.infer<typeof detailItemSchema>;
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
  refetchError: ForgeError | null;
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
