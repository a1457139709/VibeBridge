import { z } from 'zod';
import {
  CloseReason,
  ListState,
  type PrerequisiteReference,
  type ChecksConclusion,
  type IssueState,
  type PullRequestState,
} from '../../../shared/forge/forge';

export const labelSchema = z.object({ name: z.string(), color: z.string() });
const closeReasonsByStateReason = {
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
export const toIssueState = (state: GithubIssueState): IssueState =>
  state === 'OPEN' ? ListState.open : ListState.closed;
export const toStateAndCloseReason = (issue: z.infer<z.ZodObject<typeof issueStateFields>>) => ({
  state: toIssueState(issue.state),
  closedAs: issue.state === 'OPEN' || !issue.stateReason ? null : closeReasonsByStateReason[issue.stateReason],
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
export const isSamePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const repositorySchema = z.object({ nameWithOwner: z.string() });
export const toPathUnlessSameRepository = (repository: z.infer<typeof repositorySchema>, path: string) =>
  isSamePath(repository.nameWithOwner, path) ? null : repository.nameWithOwner;
export const prerequisiteSchema = z.object({
  number: z.number(),
  title: z.string(),
  state: issueStateFields.state,
  repository: repositorySchema,
});
export const prerequisiteFields = 'number title state repository { nameWithOwner }';
export const toPrerequisiteReference = (
  prerequisite: z.infer<typeof prerequisiteSchema>,
  path: string,
): PrerequisiteReference => ({
  path: toPathUnlessSameRepository(prerequisite.repository, path),
  number: prerequisite.number,
  title: prerequisite.title,
});
export const countUnlistedOpenPrerequisites = (
  listedPrerequisites: z.infer<typeof prerequisiteSchema>[],
  openPrerequisiteCount: number,
) =>
  Math.max(0, openPrerequisiteCount - listedPrerequisites.filter(prerequisite => prerequisite.state === 'OPEN').length);
export const loginSchema = z.object({ login: z.string() }).nullable();
export const issueReferenceFields = 'number title state stateReason url';
export const toIssueReference = (issue: z.infer<typeof issueReferenceSchema>) => ({
  number: issue.number,
  title: issue.title,
  ...toStateAndCloseReason(issue),
  url: issue.url,
});
export const githubPullRequestStateSchema = z.enum(['OPEN', 'MERGED', 'CLOSED']);
export type GithubPullRequestState = z.infer<typeof githubPullRequestStateSchema>;
export const GithubPullRequestState = githubPullRequestStateSchema.enum;
export function toPullRequestState(state: GithubPullRequestState, draft: boolean): PullRequestState {
  if (state === 'MERGED') return 'merged';
  if (state === 'CLOSED') return 'closed';
  return draft ? 'draft' : 'open';
}
export const githubRepositoryPermissionSchema = z.enum(['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE', 'READ']);
export type GithubRepositoryPermission = z.infer<typeof githubRepositoryPermissionSchema>;
export const GithubRepositoryPermission = githubRepositoryPermissionSchema.enum;
export const viewerPermissionSchema = githubRepositoryPermissionSchema.nullable();
export const hasWritePermission = (permission: z.infer<typeof viewerPermissionSchema>) =>
  permission === 'ADMIN' || permission === 'MAINTAIN' || permission === 'WRITE';
export const buildRepositoryLinks = (url: string) => ({
  issuePrefix: `${url}/issues/`,
  pullRequestPrefix: `${url}/pull/`,
});

export const checksConclusionsByStatusState = {
  SUCCESS: 'passed',
  FAILURE: 'failed',
  ERROR: 'failed',
  PENDING: 'pending',
  EXPECTED: 'pending',
} as const satisfies Record<GithubStatusState, ChecksConclusion>;
export const toLatestChecksConclusion = (commits: {
  nodes: { commit: { statusCheckRollup: { state: GithubStatusState } | null } }[];
}): ChecksConclusion => {
  const rollup = commits.nodes[0]?.commit.statusCheckRollup;
  return rollup ? checksConclusionsByStatusState[rollup.state] : 'none';
};
