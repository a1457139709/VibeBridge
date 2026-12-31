import { z } from 'zod';
import type { ForgeLabel } from './item';

export const mergeMethodSchema = z.enum(['merge', 'squash', 'rebase']);
export type MergeMethod = z.infer<typeof mergeMethodSchema>;
export const MergeMethod = mergeMethodSchema.enum;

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

export interface PullRequestReference {
  number: number;
  title: string;
  state: PullRequestState;
  checks: ChecksConclusion;
  url: string;
}
