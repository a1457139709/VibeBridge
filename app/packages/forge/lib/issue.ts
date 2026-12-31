import { z } from 'zod';
import type { ForgeLabel } from './item';

export type IssueState = 'open' | 'closed';

export interface IssueSummary {
  number: number;
  title: string;
  state: IssueState;
  closedAs: CloseReason | 'duplicate' | null;
  createdAt: string;
  labels: ForgeLabel[];
  openPrerequisites: PrerequisiteReference[];
  unlistedOpenPrerequisiteCount: number;
}

export interface PrerequisiteReference {
  path: string | null;
  number: number;
  title: string;
}

export interface ListedIssue extends IssueSummary {
  url: string;
  parentNumber: number | null;
  subIssues: { closed: number; total: number; issues: IssueSummary[]; unlistedCount: number };
}

export interface IssueReference {
  number: number;
  title: string;
  state: IssueState;
  closedAs: IssueSummary['closedAs'];
  url: string;
}
export const closeReasonSchema = z.enum(['completed', 'notPlanned']);
export type CloseReason = z.infer<typeof closeReasonSchema>;
export const CloseReason = closeReasonSchema.enum;
