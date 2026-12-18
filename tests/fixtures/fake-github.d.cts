export interface GhIssue {
  number: number;
  title: string;
  state: 'OPEN' | 'CLOSED';
  stateReason?: 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE' | 'REOPENED';
  createdAt: string;
  labels: { name: string; color: string }[];
  author?: string | null;
  assignees?: string[];
  bodyHTML?: string;
  comments?: { author: string | null; createdAt: string; bodyHTML: string }[];
  parent?: number;
  foreignSubIssues?: { path: string; number: number; title: string; state: 'OPEN' | 'CLOSED' }[];
  blockedBy?: (number | { path: string; number: number; title: string; state: 'OPEN' | 'CLOSED' })[];
  closedBy?: number[];
}

export interface GhPullRequest {
  number: number;
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft?: boolean;
  createdAt?: string;
  author?: string | null;
  labels?: { name: string; color: string }[];
  checks?: string | null;
  head?: string;
  base?: string;
  bodyHTML?: string;
  closes?: number[];
  comments?: { author: string | null; createdAt: string; bodyHTML: string }[];
  reviews?: {
    author: string | null;
    state: 'PENDING' | 'COMMENTED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'DISMISSED';
    createdAt?: string;
    submittedAt: string | null;
    bodyHTML: string;
  }[];
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  mergeStateStatus?: 'CLEAN' | 'HAS_HOOKS' | 'UNSTABLE' | 'DIRTY' | 'BEHIND' | 'BLOCKED' | 'DRAFT' | 'UNKNOWN';
  mergeQueue?: boolean;
  checkRuns?: (
    | {
        workflow?: string;
        name: string;
        status: string;
        conclusion: string | null;
        title?: string;
        startedAt?: string;
        completedAt?: string;
        required?: boolean;
      }
    | {
        context: string;
        state: string;
        targetUrl: string | null;
        description?: string;
        required?: boolean;
      }
  )[];
}

export interface GhState {
  account: string;
  repositories: (string | { id: number; path: string })[];
  redirects?: Record<string, string>;
  issues?: GhIssue[];
  pullRequests?: GhPullRequest[];
  labels?: { name: string; color: string }[];
  mergeMethods?: { merge?: boolean; squash?: boolean; rebase?: boolean };
  defaultMergeMethod?: 'MERGE' | 'SQUASH' | 'REBASE';
  permission?: 'ADMIN' | 'MAINTAIN' | 'WRITE' | 'TRIAGE' | 'READ';
  answerOnceAsked?: number;
  failure?: { code: number; stdout?: string; stderr?: string };
  labelPageFailure?: { code: number; stderr?: string };
}

export function answerGh(state: GhState, args: readonly string[]): { code: number; stdout: string; stderr: string };
