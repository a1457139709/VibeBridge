import { z } from 'zod';
import {
  MergeMethod,
  type Check,
  type CheckState,
  type DirectAction,
  type ListQuery,
  type PullRequestDetail,
  type PullRequestSummary,
  type TimelineEntry,
} from '../../../../shared/forge/forge';
import { DetailItemKind } from '../../../../shared/forge-sidebar/sidebar-data';
import {
  repositoryIdentityFields,
  repositoryIdentitySchema,
  fetchItemsByNumber,
  fetchGraphql,
  fetchListPage,
  buildListPageQuery,
  buildListPageSchema,
  type RepositoryResponse,
  type RepositoryAt,
} from './client';
import {
  githubStatusStateSchema,
  toLatestChecksConclusion,
  toIssueReference,
  issueReferenceFields,
  issueReferenceSchema,
  labelSchema,
  loginSchema,
  githubPullRequestStateSchema,
  toPullRequestState,
  relatedLimit,
  buildRepositoryLinks,
  hasWritePermission,
  viewerPermissionSchema,
} from './fields';

const listedPullRequestSchema = z.object({
  number: z.number(),
  title: z.string(),
  state: githubPullRequestStateSchema,
  isDraft: z.boolean(),
  createdAt: z.string(),
  author: z.object({ login: z.string() }).nullable(),
  labels: z.object({ nodes: z.array(labelSchema) }),
  commits: z.object({
    nodes: z.array(
      z.object({ commit: z.object({ statusCheckRollup: z.object({ state: githubStatusStateSchema }).nullable() }) }),
    ),
  }),
});
const pullRequestPageSchema = buildListPageSchema(listedPullRequestSchema);
const listedPullRequestFields = `number title state isDraft createdAt author { login }
      labels(first: 20) { nodes { name color } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;
const pullRequestPageQuery = buildListPageQuery(`... on PullRequest { ${listedPullRequestFields} }`);

const toPullRequestSummary = (pull: z.infer<typeof listedPullRequestSchema>): PullRequestSummary => ({
  number: pull.number,
  title: pull.title,
  state: toPullRequestState(pull.state, pull.isDraft),
  createdAt: pull.createdAt,
  author: pull.author?.login ?? null,
  checks: toLatestChecksConclusion(pull.commits),
  labels: pull.labels.nodes,
});

export async function fetchPullRequestPage(at: RepositoryAt, query: ListQuery) {
  const { page, frame } = await fetchListPage(at, {
    searchType: 'pr',
    pageQuery: pullRequestPageQuery,
    schema: pullRequestPageSchema,
    query,
  });
  return {
    respondingRepository: page.repository,
    data: { items: page.search.nodes.map(toPullRequestSummary), ...frame },
  };
}

export async function fetchPullRequestsByNumber(at: RepositoryAt, numbers: number[]) {
  const response = await fetchItemsByNumber(at, {
    item: DetailItemKind.pullRequest,
    fields: listedPullRequestFields,
    node: listedPullRequestSchema,
    numbers,
  });
  return { respondingRepository: response.repository, data: response.items.map(toPullRequestSummary) };
}

type PullRequestAction = Extract<DirectAction, { kind: 'merge' | 'closePullRequest' | 'reopenPullRequest' }>;

export const buildPullRequestActionArgs = (action: PullRequestAction): string[] => {
  const number = String(action.number);
  switch (action.kind) {
    case 'merge':
      return ['pr', 'merge', number, `--${action.method}`];
    case 'closePullRequest':
      return ['pr', 'close', number];
    case 'reopenPullRequest':
      return ['pr', 'reopen', number];
  }
};

const checkContextSchema = z.discriminatedUnion('__typename', [
  z.object({
    __typename: z.literal('CheckRun'),
    name: z.string(),
    status: z.string(),
    conclusion: z.string().nullable(),
    title: z.string().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    permalink: z.string(),
    isRequired: z.boolean(),
    checkSuite: z.object({ workflowRun: z.object({ workflow: z.object({ name: z.string() }) }).nullable() }).nullable(),
  }),
  z.object({
    __typename: z.literal('StatusContext'),
    context: z.string(),
    state: z.string(),
    description: z.string().nullable(),
    targetUrl: z.string().nullable(),
    isRequired: z.boolean(),
  }),
]);
const stateCountsSchema = z.array(z.object({ state: z.string(), count: z.number() })).nullable();
const githubMergeMethodSchema = z.enum(['MERGE', 'SQUASH', 'REBASE']);
export type GithubMergeMethod = z.infer<typeof githubMergeMethodSchema>;
export const GithubMergeMethod = githubMergeMethodSchema.enum;
const githubReviewStateSchema = z.enum(['PENDING', 'COMMENTED', 'APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);
export type GithubReviewState = z.infer<typeof githubReviewStateSchema>;
export const GithubReviewState = githubReviewStateSchema.enum;
const githubReviewDecisionSchema = z.enum(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']);
export type GithubReviewDecision = z.infer<typeof githubReviewDecisionSchema>;
export const GithubReviewDecision = githubReviewDecisionSchema.enum;
const githubMergeStateStatusSchema = z.enum([
  'CLEAN',
  'HAS_HOOKS',
  'UNSTABLE',
  'DIRTY',
  'BEHIND',
  'BLOCKED',
  'DRAFT',
  'UNKNOWN',
]);
export type GithubMergeStateStatus = z.infer<typeof githubMergeStateStatusSchema>;
export const GithubMergeStateStatus = githubMergeStateStatusSchema.enum;
const pullRequestDetailSchema = z.object({
  repository: z.object({
    ...repositoryIdentitySchema,
    url: z.string(),
    viewerPermission: viewerPermissionSchema,
    mergeCommitAllowed: z.boolean(),
    squashMergeAllowed: z.boolean(),
    rebaseMergeAllowed: z.boolean(),
    viewerDefaultMergeMethod: githubMergeMethodSchema,
    pullRequest: z.object({
      number: z.number(),
      title: z.string(),
      state: githubPullRequestStateSchema,
      isDraft: z.boolean(),
      createdAt: z.string(),
      url: z.string(),
      bodyHTML: z.string(),
      author: loginSchema,
      headRefName: z.string(),
      baseRefName: z.string(),
      labels: z.object({ nodes: z.array(labelSchema) }),
      closingIssuesReferences: z.object({ nodes: z.array(issueReferenceSchema) }),
      comments: z.object({
        totalCount: z.number(),
        nodes: z.array(z.object({ author: loginSchema, createdAt: z.string(), bodyHTML: z.string() })),
      }),
      reviews: z.object({
        totalCount: z.number(),
        nodes: z.array(
          z.object({
            author: loginSchema,
            state: githubReviewStateSchema,
            createdAt: z.string(),
            submittedAt: z.string().nullable(),
            bodyHTML: z.string(),
          }),
        ),
      }),
      reviewDecision: githubReviewDecisionSchema.nullable(),
      mergeStateStatus: githubMergeStateStatusSchema,
      isMergeQueueEnabled: z.boolean(),
      checksUrl: z.string(),
      commits: z.object({
        nodes: z.array(
          z.object({
            commit: z.object({
              statusCheckRollup: z
                .object({
                  state: z.string(),
                  contexts: z.object({
                    totalCount: z.number(),
                    checkRunCountsByState: stateCountsSchema,
                    statusContextCountsByState: stateCountsSchema,
                    nodes: z.array(checkContextSchema),
                  }),
                })
                .nullable(),
            }),
          }),
        ),
      }),
    }),
  }),
});
const checksLimit = 100,
  timelineLimit = 100;
const pullRequestDetailQuery = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { ${repositoryIdentityFields} url viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod pullRequest(number: $number) {
    number title state isDraft createdAt url bodyHTML author { login } headRefName baseRefName
    labels(first: 20) { nodes { name color } }
    closingIssuesReferences(first: ${relatedLimit}) { nodes { ${issueReferenceFields} } }
    comments(last: ${timelineLimit}) { totalCount nodes { author { login } createdAt bodyHTML } }
    reviews(last: ${timelineLimit}) { totalCount nodes { author { login } state createdAt submittedAt bodyHTML } }
    reviewDecision mergeStateStatus isMergeQueueEnabled checksUrl
    commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: ${checksLimit}) {
      totalCount checkRunCountsByState { state count } statusContextCountsByState { state count }
      nodes { __typename
        ... on CheckRun { name status conclusion title startedAt completedAt permalink isRequired(pullRequestNumber: $number)
          checkSuite { workflowRun { workflow { name } } } }
        ... on StatusContext { context state description targetUrl isRequired(pullRequestNumber: $number) }
      }
    } } } } }
  } }
}`;
const reviewDecisionsByGithubDecision = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changesRequested',
  REVIEW_REQUIRED: 'reviewRequired',
} as const;
const mergeMethodsByGithubMethod = {
  MERGE: MergeMethod.merge,
  SQUASH: MergeMethod.squash,
  REBASE: MergeMethod.rebase,
} as const;
const mergeStatesByStatus = {
  CLEAN: 'clean',
  HAS_HOOKS: 'hasHooks',
  UNSTABLE: 'unstable',
  DIRTY: 'dirty',
  BEHIND: 'behind',
  BLOCKED: 'blocked',
  DRAFT: null,
  UNKNOWN: 'unknown',
} as const;
const checkStatesByGithubState = new Map<string, CheckState>(
  Object.entries({
    QUEUED: { outcome: 'queued', tone: 'pending' },
    IN_PROGRESS: { outcome: 'inProgress', tone: 'pending' },
    WAITING: { outcome: 'waiting', tone: 'pending' },
    PENDING: { outcome: 'pending', tone: 'pending' },
    REQUESTED: { outcome: 'requested', tone: 'pending' },
    EXPECTED: { outcome: 'expected', tone: 'pending' },
    COMPLETED: { outcome: 'completed', tone: 'neutral' },
    SUCCESS: { outcome: 'success', tone: 'passed' },
    FAILURE: { outcome: 'failure', tone: 'failed' },
    ERROR: { outcome: 'error', tone: 'failed' },
    CANCELLED: { outcome: 'cancelled', tone: 'failed' },
    TIMED_OUT: { outcome: 'timedOut', tone: 'failed' },
    ACTION_REQUIRED: { outcome: 'actionRequired', tone: 'failed' },
    STARTUP_FAILURE: { outcome: 'startupFailure', tone: 'failed' },
    NEUTRAL: { outcome: 'neutral', tone: 'neutral' },
    SKIPPED: { outcome: 'skipped', tone: 'neutral' },
    STALE: { outcome: 'stale', tone: 'neutral' },
  } as const satisfies Record<string, CheckState>),
);
const toCheckState = (rawState: string): CheckState =>
  checkStatesByGithubState.get(rawState) ?? { outcome: 'unrecognized', rawState, tone: 'neutral' };
const toCheck = (context: z.infer<typeof checkContextSchema>): Check =>
  context.__typename === 'CheckRun'
    ? {
        ...toCheckState(context.status === 'COMPLETED' && context.conclusion ? context.conclusion : context.status),
        workflow: context.checkSuite?.workflowRun?.workflow.name ?? null,
        name: context.name,
        description: context.title,
        required: context.isRequired,
        startedAt: context.startedAt,
        completedAt: context.completedAt,
        url: context.permalink,
      }
    : {
        ...toCheckState(context.state),
        workflow: null,
        name: context.context,
        description: context.description,
        required: context.isRequired,
        startedAt: null,
        completedAt: null,
        url: context.targetUrl,
      };
type FetchedPullRequest = z.infer<typeof pullRequestDetailSchema>['repository']['pullRequest'];
function toPullRequestChecks(pull: FetchedPullRequest) {
  const rollup = pull.commits.nodes[0]?.commit.statusCheckRollup;
  const countsByOutcome = new Map<string, CheckState & { count: number }>();
  for (const { state, count } of [
    ...(rollup?.contexts.checkRunCountsByState ?? []),
    ...(rollup?.contexts.statusContextCountsByState ?? []),
  ]) {
    const checkState = toCheckState(state);
    const key = checkState.outcome === 'unrecognized' ? `unrecognized ${checkState.rawState}` : checkState.outcome;
    const tally = countsByOutcome.get(key);
    if (count) countsByOutcome.set(key, { ...checkState, count: (tally?.count ?? 0) + count });
  }
  return {
    state: rollup ? toCheckState(rollup.state) : null,
    counts: [...countsByOutcome.values()],
    total: rollup?.contexts.totalCount ?? 0,
    url: pull.checksUrl,
    listedChecks: (rollup?.contexts.nodes ?? []).map(toCheck),
  };
}
const reviewVerdictsByState = {
  COMMENTED: 'commented',
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changesRequested',
  DISMISSED: 'dismissed',
} as const;

const findTruncationTime = (connection: { totalCount: number; nodes: unknown[] }, fetchedTimes: string[]) =>
  connection.totalCount > connection.nodes.length ? fetchedTimes.toSorted()[0] : undefined;

function toLatestTimeline({ comments, reviews }: FetchedPullRequest) {
  const fetchedEntries: { entry: TimelineEntry; entersTimeline: boolean }[] = [
    ...comments.nodes.map(comment => ({
      entry: {
        author: comment.author?.login ?? null,
        createdAt: comment.createdAt,
        html: comment.bodyHTML,
        verdict: null,
      },
      entersTimeline: true,
    })),
    ...reviews.nodes.map(({ state, submittedAt, createdAt, ...review }) => ({
      entry: {
        author: review.author?.login ?? null,
        createdAt: submittedAt ?? createdAt,
        html: review.bodyHTML,
        verdict: state === 'PENDING' ? null : reviewVerdictsByState[state],
      },
      entersTimeline: state !== 'PENDING' && submittedAt !== null && !!review.bodyHTML.trim(),
    })),
  ].sort((a, b) => a.entry.createdAt.localeCompare(b.entry.createdAt));
  const timelineStart = [
    findTruncationTime(
      comments,
      comments.nodes.map(comment => comment.createdAt),
    ),
    findTruncationTime(
      reviews,
      reviews.nodes.map(review => review.submittedAt ?? review.createdAt),
    ),
  ]
    .filter(time => time !== undefined)
    .toSorted()
    .at(-1);
  const timeline: TimelineEntry[] = [];
  let coveredEntryCount = 0;
  for (const { entry, entersTimeline } of fetchedEntries.reverse()) {
    if (timeline.length === timelineLimit || (timelineStart !== undefined && entry.createdAt < timelineStart)) break;
    coveredEntryCount++;
    if (entersTimeline) timeline.unshift(entry);
  }
  return { timeline, earlierEntryCount: comments.totalCount + reviews.totalCount - coveredEntryCount };
}

export async function fetchPullRequestDetail(
  { gh, path }: RepositoryAt,
  number: number,
): Promise<RepositoryResponse<PullRequestDetail>> {
  const [owner, name] = path.split('/');
  const { repository } = await fetchGraphql(gh, {
    query: pullRequestDetailQuery,
    variables: { owner, name, number },
    schema: pullRequestDetailSchema,
  });
  const { pullRequest: pull } = repository;
  const { timeline, earlierEntryCount } = toLatestTimeline(pull);
  const detail: PullRequestDetail = {
    number: pull.number,
    title: pull.title,
    state: toPullRequestState(pull.state, pull.isDraft),
    createdAt: pull.createdAt,
    author: pull.author?.login ?? null,
    labels: pull.labels.nodes,
    url: pull.url,
    changesUrl: `${pull.url}/files`,
    head: pull.headRefName,
    base: pull.baseRefName,
    body: pull.bodyHTML,
    timeline,
    earlierEntryCount,
    closingIssues: pull.closingIssuesReferences.nodes.map(toIssueReference),
    links: buildRepositoryLinks(repository.url),
    reviewDecision: pull.reviewDecision && reviewDecisionsByGithubDecision[pull.reviewDecision],
    checks: toPullRequestChecks(pull),
    mergeState: mergeStatesByStatus[pull.mergeStateStatus],
    mergeOptions: {
      methods: (
        [
          [MergeMethod.merge, repository.mergeCommitAllowed],
          [MergeMethod.squash, repository.squashMergeAllowed],
          [MergeMethod.rebase, repository.rebaseMergeAllowed],
        ] as const
      )
        .filter(([, allowed]) => allowed)
        .map(([method]) => method),
      defaultMethod: mergeMethodsByGithubMethod[repository.viewerDefaultMergeMethod],
      queueEnabled: pull.isMergeQueueEnabled,
    },
    canWrite: hasWritePermission(repository.viewerPermission),
  };
  return { respondingRepository: repository, data: detail };
}
