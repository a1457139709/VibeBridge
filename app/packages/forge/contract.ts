import { z } from 'zod';
import { encodeMessage } from '../localization/messages';

export const forgeIdSchema = z.enum(['github']);
export type ForgeId = z.infer<typeof forgeIdSchema>;
export const ForgeId = forgeIdSchema.enum;

export interface RepositoryReference {
  forge: ForgeId;
  host: string;
  id: string;
  path: string;
}
export const repositoryReferenceSchema = z.object({
  forge: forgeIdSchema,
  host: z.string().min(1),
  id: z.string().min(1),
  path: z.string().min(1),
});
export const isSameRepository = (a: RepositoryReference | null, b: RepositoryReference | null) =>
  a === b || (!!a && !!b && a.forge === b.forge && a.host === b.host && a.id === b.id);

export const findOriginElsewhereThanBinding = (
  bound: RepositoryReference | null,
  choices: ForgeResult<RepositoryChoices> | null | undefined,
) =>
  bound && choices?.ok && choices.value.origin && !isSameRepository(choices.value.origin, bound)
    ? choices.value.origin
    : null;

export interface ForgeCapabilities {
  subIssues: boolean;
  prerequisites: boolean;
  requiredChecks: boolean;
  mergeQueue: boolean;
  mergeMethods: readonly MergeMethod[];
}

export const mergeMethodSchema = z.enum(['merge', 'squash', 'rebase']);
export type MergeMethod = z.infer<typeof mergeMethodSchema>;
export const MergeMethod = mergeMethodSchema.enum;

export interface ForgePresentation {
  name: string;
  cli: string;
  installUrl: string;
  loginCommand: string;
}

export interface ForgeDescription {
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
}

export type ForgeError =
  | { kind: 'notInstalled' }
  | { kind: 'loggedOut'; detail: string }
  | { kind: 'inaccessible'; detail: string; account: string | null }
  | { kind: 'transient'; detail: string };

export type ForgeResult<T> = { ok: true; value: T } | { ok: false; error: ForgeError };
export const forgeErrorText = (error: ForgeError, cli: string) =>
  error.kind === 'notInstalled' ? encodeMessage('forgeNotInstalled', { cli }) : error.detail;

export interface RepositoryChoices {
  account: string;
  repositories: RepositoryReference[];
  origin: RepositoryReference | null;
}

export interface ForgeLabel {
  name: string;
  color: string;
}

export const listStateSchema = z.enum(['open', 'closed']);
export type ListState = z.infer<typeof listStateSchema>;
export const ListState = listStateSchema.enum;
export type ListCounts = Record<ListState, number>;
export type IssueState = 'open' | 'closed';

export interface IssueSummary {
  number: number;
  title: string;
  state: IssueState;
  closedAs: CloseReason | 'duplicate' | null;
  createdAt: string;
  labels: ForgeLabel[];
  openPrerequisites: PrerequisiteReference[];
  unlistedOpenPrerequisites: number;
}

export interface PrerequisiteReference {
  path: string | null;
  number: number;
  title: string;
}

export interface ListedIssue extends IssueSummary {
  url: string;
  parent: number | null;
  subIssues: { closed: number; total: number; issues: IssueSummary[]; unlisted: number };
}

export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed';
export type ChecksConclusion = 'passed' | 'failed' | 'pending' | 'none';
export interface PullRequestSummary {
  number: number;
  title: string;
  state: PullRequestState;
  createdAt: string;
  author: string | null;
  checks: ChecksConclusion;
  labels: ForgeLabel[];
}

export const listQuerySchema = z.object({
  filter: z.object({ search: z.string(), state: listStateSchema, labels: z.array(z.string()) }),
  cursor: z.string().nullable(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
export type ListFilter = ListQuery['filter'];
export const isSameFilter = (a: ListFilter, b: ListFilter) =>
  a.search === b.search && a.state === b.state && a.labels.join('\n') === b.labels.join('\n');

export interface ListPage<Item> {
  items: Item[];
  nextCursor: string | null;
  labels: ForgeLabel[];
  counts: ListCounts;
}

export interface IssueReference {
  number: number;
  title: string;
  state: IssueState;
  closedAs: IssueSummary['closedAs'];
  url: string;
}
export interface RelatedPrerequisite extends PrerequisiteReference {
  state: IssueState;
}
export interface RelatedIssue extends IssueReference {
  path: string | null;
}
export interface SubIssue extends RelatedIssue {
  prerequisites: RelatedPrerequisite[];
  unlistedOpenPrerequisites: number;
}
export interface PullRequestReference {
  number: number;
  title: string;
  state: PullRequestState;
  checks: ChecksConclusion;
  url: string;
}
export interface SubIssueProgress {
  closed: number;
  total: number;
}
export interface ForgeLinks {
  issuePrefix: string;
  pullRequestPrefix: string;
}
export interface ForgeComment {
  author: string | null;
  createdAt: string;
  html: string;
}

export interface IssueDetail extends Omit<IssueSummary, 'openPrerequisites' | 'unlistedOpenPrerequisites'> {
  url: string;
  author: string | null;
  assignees: string[];
  body: string;
  comments: ForgeComment[];
  commentCount: number;
  parent: (IssueReference & { progress: SubIssueProgress; subIssues: SubIssue[] }) | null;
  subIssues: SubIssue[];
  subIssueProgress: SubIssueProgress;
  prerequisites: RelatedIssue[];
  prerequisiteTotal: number;
  followUps: RelatedIssue[];
  followUpTotal: number;
  closingPullRequests: PullRequestReference[];
  links: ForgeLinks;
  canWrite: boolean;
}
export const itemNumberSchema = z.number().int().positive();
export const itemsPerRead = 100;
export const detailItemKindSchema = z.enum(['issue', 'pullRequest']);
export type DetailItemKind = z.infer<typeof detailItemKindSchema>;
export const DetailItemKind = detailItemKindSchema.enum;
export const detailItemSchema = z.object({ kind: detailItemKindSchema, number: itemNumberSchema });
export type DetailItem = z.infer<typeof detailItemSchema>;
export const itemNumbersSchema = z.array(itemNumberSchema).max(itemsPerRead);

export type ReviewVerdict = 'approved' | 'changesRequested' | 'commented' | 'dismissed';
export interface TimelineEntry extends ForgeComment {
  verdict: ReviewVerdict | null;
}

export type ReviewDecision = 'approved' | 'changesRequested' | 'reviewRequired';
export type MergeState = 'clean' | 'hasHooks' | 'unstable' | 'dirty' | 'behind' | 'blocked' | 'unknown';
export type CheckOutcome =
  | 'queued'
  | 'inProgress'
  | 'waiting'
  | 'pending'
  | 'requested'
  | 'expected'
  | 'completed'
  | 'success'
  | 'failure'
  | 'error'
  | 'cancelled'
  | 'timedOut'
  | 'actionRequired'
  | 'startupFailure'
  | 'neutral'
  | 'skipped'
  | 'stale';
export type CheckTone = 'passed' | 'failed' | 'pending' | 'neutral';
export type CheckState =
  | { outcome: CheckOutcome; tone: CheckTone }
  | { outcome: 'unrecognized'; raw: string; tone: 'neutral' };
export type Check = CheckState & {
  workflow: string | null;
  name: string;
  description: string | null;
  required: boolean;
  startedAt: string | null;
  completedAt: string | null;
  url: string | null;
};
export interface PullRequestChecks {
  state: CheckState | null;
  counts: (CheckState & { count: number })[];
  total: number;
  url: string;
  listed: Check[];
}

export interface PullRequestDetail extends Omit<PullRequestSummary, 'checks'> {
  url: string;
  changesUrl: string;
  head: string;
  base: string;
  body: string;
  timeline: TimelineEntry[];
  earlierEntries: number;
  closingIssues: IssueReference[];
  links: ForgeLinks;
  reviewDecision: ReviewDecision | null;
  checks: PullRequestChecks;
  mergeState: MergeState | null;
  mergeOptions: { methods: MergeMethod[]; defaultMethod: MergeMethod; queue: boolean };
  canWrite: boolean;
}

export const closeReasonSchema = z.enum(['completed', 'notPlanned']);
export type CloseReason = z.infer<typeof closeReasonSchema>;
export const CloseReason = closeReasonSchema.enum;
export const directActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('closeIssue'), number: itemNumberSchema, reason: closeReasonSchema }),
  z.object({ kind: z.literal('reopenIssue'), number: itemNumberSchema }),
  z.object({ kind: z.literal('merge'), number: itemNumberSchema, method: mergeMethodSchema }),
  z.object({ kind: z.literal('closePullRequest'), number: itemNumberSchema }),
  z.object({ kind: z.literal('reopenPullRequest'), number: itemNumberSchema }),
]);
export type DirectAction = z.infer<typeof directActionSchema>;
