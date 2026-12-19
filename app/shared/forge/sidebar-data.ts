import { z } from 'zod';
import {
  listQuerySchema,
  type DetailItem,
  type ForgeError,
  type ForgeResult,
  type IssueDetail,
  type ListFilter,
  type ListPage,
  type ListedIssue,
  type PullRequestDetail,
  type PullRequestSummary,
  type RepositoryChoices,
} from '../../packages/forge/contract';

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
