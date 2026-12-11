import { z } from 'zod';
import {
  CloseReason,
  ListState,
  type BlockerReference,
  type ChecksConclusion,
  type IssueState,
  type PullRequestState,
} from '../../shared/forge/forge';

export const labelSchema = z.object({ name: z.string(), color: z.string() });
const closedAs = {
  COMPLETED: CloseReason.completed,
  NOT_PLANNED: CloseReason.notPlanned,
  DUPLICATE: 'duplicate',
  REOPENED: null,
} as const;
export const githubIssueStateSchema = z.enum(['OPEN', 'CLOSED']);
export type GithubIssueState = z.infer<typeof githubIssueStateSchema>;
export const GithubIssueState = githubIssueStateSchema.enum;
export const githubIssueStateReasonSchema = z.enum(['COMPLETED', 'NOT_PLANNED', 'DUPLICATE', 'REOPENED']);
export type GithubIssueStateReason = z.infer<typeof githubIssueStateReasonSchema>;
export const GithubIssueStateReason = githubIssueStateReasonSchema.enum;
export const issueStateFields = {
  state: githubIssueStateSchema,
  stateReason: githubIssueStateReasonSchema.nullable(),
};
export const openOrClosed = (state: GithubIssueState): IssueState =>
  state === 'OPEN' ? ListState.open : ListState.closed;
export const issueState = (issue: z.infer<z.ZodObject<typeof issueStateFields>>) => ({
  state: openOrClosed(issue.state),
  closedAs: issue.state === 'OPEN' || !issue.stateReason ? null : closedAs[issue.stateReason],
});
export const githubStatusStateSchema = z.enum(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']);
export type GithubStatusState = z.infer<typeof githubStatusStateSchema>;
export const GithubStatusState = githubStatusStateSchema.enum;
export const relatedLimit = 50;
export const issueReferenceSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  ...issueStateFields,
});
export const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const repositorySchema = z.object({ nameWithOwner: z.string() });
export const pathUnlessSameRepository = (repository: z.infer<typeof repositorySchema>, path: string) =>
  samePath(repository.nameWithOwner, path) ? null : repository.nameWithOwner;
export const blockerSchema = z.object({
  number: z.number(),
  title: z.string(),
  state: issueStateFields.state,
  repository: repositorySchema,
});
export const blockerFields = 'number title state repository { nameWithOwner }';
export const blockerReference = (blocker: z.infer<typeof blockerSchema>, path: string): BlockerReference => ({
  path: pathUnlessSameRepository(blocker.repository, path),
  number: blocker.number,
  title: blocker.title,
});
export const unlistedOpenBlockers = (listed: z.infer<typeof blockerSchema>[], openTotal: number) =>
  Math.max(0, openTotal - listed.filter(blocker => blocker.state === 'OPEN').length);
export const loginSchema = z.object({ login: z.string() }).nullable();
export const issueReferenceFields = 'number title state stateReason url';
export const issueReference = (issue: z.infer<typeof issueReferenceSchema>) => ({
  number: issue.number,
  title: issue.title,
  ...issueState(issue),
  url: issue.url,
});
export const githubPullRequestStateSchema = z.enum(['OPEN', 'MERGED', 'CLOSED']);
export type GithubPullRequestState = z.infer<typeof githubPullRequestStateSchema>;
export const GithubPullRequestState = githubPullRequestStateSchema.enum;
export const pullRequestState = (state: GithubPullRequestState, draft: boolean): PullRequestState =>
  state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : draft ? 'draft' : 'open';
export const githubRepositoryPermissionSchema = z.enum(['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE', 'READ']);
export type GithubRepositoryPermission = z.infer<typeof githubRepositoryPermissionSchema>;
export const GithubRepositoryPermission = githubRepositoryPermissionSchema.enum;
export const viewerPermission = githubRepositoryPermissionSchema.nullable();
export const canWrite = (permission: z.infer<typeof viewerPermission>) =>
  permission === 'ADMIN' || permission === 'MAINTAIN' || permission === 'WRITE';
export const repositoryLinks = (url: string) => ({ issuePrefix: `${url}/issues/`, pullRequestPrefix: `${url}/pull/` });
export const answeringFields = 'databaseId nameWithOwner';
export const answeringSchema = { databaseId: z.number(), nameWithOwner: z.string() };
export const answeredBy = (repository: { databaseId: number; nameWithOwner: string }) => ({
  id: String(repository.databaseId),
  path: repository.nameWithOwner,
});

export const statusStateResult = {
  SUCCESS: 'passed',
  FAILURE: 'failed',
  ERROR: 'failed',
  PENDING: 'pending',
  EXPECTED: 'pending',
} as const satisfies Record<GithubStatusState, ChecksConclusion>;
export const latestChecks = (commits: {
  nodes: { commit: { statusCheckRollup: { state: GithubStatusState } | null } }[];
}): ChecksConclusion => {
  const rollup = commits.nodes[0]?.commit.statusCheckRollup;
  return rollup ? statusStateResult[rollup.state] : 'none';
};
