export interface GhIssue {
  number: number;
  title: string;
  state: string;
  stateReason?: string;
  createdAt: string;
  labels: { name: string; color: string }[];
  author?: string | null;
  assignees?: string[];
  bodyHTML?: string;
  comments?: { author: string | null; createdAt: string; bodyHTML: string }[];
  parent?: number;
  foreignSubIssues?: { path: string; number: number; title: string; state: string }[];
  blockedBy?: (number | { path: string; number: number; title: string; state: string })[];
  closedBy?: number[];
}

export interface GhPullRequest {
  number: number;
  title: string;
  state: string;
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
    state: string;
    createdAt?: string;
    submittedAt: string | null;
    bodyHTML: string;
  }[];
  reviewDecision?: string | null;
  mergeStateStatus?: string;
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
  defaultMergeMethod?: string;
  permission?: string;
  failure?: { code: number; stdout?: string; stderr?: string };
  labelPageFailure?: { code: number; stderr?: string };
}

export function answerGh(state: GhState, args: readonly string[]): { code: number; stdout: string; stderr: string };
