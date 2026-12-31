import type { IssueReference } from './issue';
import type { ForgeLinks, ForgeComment } from './item';
import type { PullRequestSummary, MergeMethod } from './pull-request';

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
  | { outcome: 'unrecognized'; rawState: string; tone: 'neutral' };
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
  listedChecks: Check[];
}

export interface PullRequestDetail extends Omit<PullRequestSummary, 'checks'> {
  url: string;
  changesUrl: string;
  head: string;
  base: string;
  body: string;
  timeline: TimelineEntry[];
  earlierEntryCount: number;
  closingIssues: IssueReference[];
  links: ForgeLinks;
  reviewDecision: ReviewDecision | null;
  checks: PullRequestChecks;
  mergeState: MergeState | null;
  mergeOptions: { methods: MergeMethod[]; defaultMethod: MergeMethod; queueEnabled: boolean };
  canWrite: boolean;
}
