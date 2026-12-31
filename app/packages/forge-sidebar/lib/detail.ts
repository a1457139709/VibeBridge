import { z } from 'zod';
import {
  itemNumberSchema,
  type ForgeError,
  type ForgeResult,
  type IssueDetail,
  type PullRequestDetail,
} from '#packages/forge/domain';
import type { ForgeListItems, ForgeListTab } from './forge-lists';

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
