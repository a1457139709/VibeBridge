import { z } from 'zod';
import {
  listQuerySchema,
  type ForgeResult,
  type ListFilter,
  type ListPage,
  type ListedIssue,
  type PullRequestSummary,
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
