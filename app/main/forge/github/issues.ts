import { z } from 'zod';
import {
  CloseReason,
  type DirectAction,
  type IssueDetail,
  type IssueSummary,
  type ListedIssue,
  type ListQuery,
  type RelatedIssue,
  type SubIssue,
} from '../../../shared/forge/forge';
import { DetailItemKind } from '../../../shared/forge/sidebar-data';
import {
  answeringFields,
  answeringSchema,
  byNumber,
  graphql,
  listPage,
  listPageQuery,
  listPageSchema,
  type Answered,
  type RepositoryAt,
} from './client';
import {
  GithubIssueState,
  canWrite,
  countUnlistedOpenPrerequisites,
  githubPullRequestStateSchema,
  githubStatusStateSchema,
  issueReference,
  issueReferenceFields,
  issueReferenceSchema,
  issueState,
  issueStateFields,
  labelSchema,
  latestChecks,
  loginSchema,
  openOrClosed,
  pathUnlessSameRepository,
  prerequisiteFields,
  prerequisiteSchema,
  pullRequestState,
  relatedLimit,
  repositoryLinks,
  repositorySchema,
  samePath,
  toPrerequisiteReference,
  viewerPermission,
} from './fields';

const issueSchema = z.object({
  number: z.number(),
  title: z.string(),
  ...issueStateFields,
  createdAt: z.string(),
  labels: z.object({ nodes: z.array(labelSchema) }),
  repository: repositorySchema,
  blockedBy: z.object({ nodes: z.array(prerequisiteSchema) }),
  issueDependenciesSummary: z.object({ blockedBy: z.number() }),
});
const listedIssueSchema = issueSchema.extend({
  url: z.string(),
  parent: z.object({ number: z.number(), repository: repositorySchema }).nullable(),
  subIssuesSummary: z.object({ total: z.number(), completed: z.number() }),
  subIssues: z.object({ nodes: z.array(issueSchema) }),
});
const issuePageSchema = listPageSchema(listedIssueSchema);
const issueFields = `number title state stateReason createdAt labels(first: 20) { nodes { name color } } repository { nameWithOwner }
      blockedBy(first: 20) { nodes { ${prerequisiteFields} } } issueDependenciesSummary { blockedBy }`;
const listedIssueFields = `${issueFields} url
      parent { number repository { nameWithOwner } }
      subIssuesSummary { total completed }
      subIssues(first: ${relatedLimit}) { nodes { ${issueFields} } }`;
const issuePageQuery = listPageQuery(`... on Issue { ${listedIssueFields} }`);

function issueSummary(issue: z.infer<typeof issueSchema>, path: string): IssueSummary {
  return {
    number: issue.number,
    title: issue.title,
    ...issueState(issue),
    createdAt: issue.createdAt,
    labels: issue.labels.nodes,
    openPrerequisites: issue.blockedBy.nodes
      .filter(prerequisite => prerequisite.state === GithubIssueState.OPEN)
      .map(prerequisite => toPrerequisiteReference(prerequisite, path)),
    unlistedOpenPrerequisites: countUnlistedOpenPrerequisites(
      issue.blockedBy.nodes,
      issue.issueDependenciesSummary.blockedBy,
    ),
  };
}

function listedIssue(issue: z.infer<typeof listedIssueSchema>, path: string): ListedIssue {
  return {
    ...issueSummary(issue, path),
    url: issue.url,
    parent: issue.parent && samePath(issue.parent.repository.nameWithOwner, path) ? issue.parent.number : null,
    subIssues: {
      closed: issue.subIssuesSummary.completed,
      total: issue.subIssuesSummary.total,
      issues: issue.subIssues.nodes
        .filter(child => samePath(child.repository.nameWithOwner, path))
        .map(child => issueSummary(child, path)),
      unlisted: Math.max(0, issue.subIssuesSummary.total - issue.subIssues.nodes.length),
    },
  };
}

export async function issuePage(at: RepositoryAt, query: ListQuery) {
  const { data, frame } = await listPage(
    at,
    { searchType: 'issue', pageQuery: issuePageQuery, schema: issuePageSchema },
    query,
  );
  return {
    answeredBy: data.repository,
    data: { items: data.search.nodes.map(issue => listedIssue(issue, at.path)), ...frame },
  };
}

export async function issuesByNumber(at: RepositoryAt, numbers: number[]) {
  const read = await byNumber(
    at,
    { item: DetailItemKind.issue, fields: listedIssueFields, node: listedIssueSchema },
    numbers,
  );
  return { answeredBy: read.repository, data: read.items.map(issue => listedIssue(issue, at.path)) };
}

type IssueAction = Extract<DirectAction, { kind: 'closeIssue' | 'reopenIssue' }>;

export const issueActionArgs = (action: IssueAction): string[] => {
  const number = String(action.number);
  switch (action.kind) {
    case 'closeIssue':
      return [
        'issue',
        'close',
        number,
        '--reason',
        action.reason === CloseReason.completed ? 'completed' : 'not planned',
      ];
    case 'reopenIssue':
      return ['issue', 'reopen', number];
  }
};

const relatedIssueSchema = issueReferenceSchema.extend({ repository: repositorySchema });
const relatedIssueFields = `${issueReferenceFields} repository { nameWithOwner }`;
const subIssueSchema = relatedIssueSchema.extend({
  blockedBy: z.object({ nodes: z.array(prerequisiteSchema) }),
  issueDependenciesSummary: z.object({ blockedBy: z.number() }),
});
const subIssueFields = `${relatedIssueFields}
      blockedBy(first: ${relatedLimit}) { nodes { ${prerequisiteFields} } }
      issueDependenciesSummary { blockedBy }`;
const issueDetailSchema = z.object({
  repository: z.object({
    ...answeringSchema,
    url: z.string(),
    viewerPermission,
    issue: z.object({
      number: z.number(),
      title: z.string(),
      ...issueStateFields,
      createdAt: z.string(),
      url: z.string(),
      bodyHTML: z.string(),
      author: loginSchema,
      assignees: z.object({ nodes: z.array(z.object({ login: z.string() })) }),
      labels: z.object({ nodes: z.array(labelSchema) }),
      comments: z.object({
        totalCount: z.number(),
        nodes: z.array(z.object({ author: loginSchema, createdAt: z.string(), bodyHTML: z.string() })),
      }),
      parent: issueReferenceSchema
        .extend({
          subIssuesSummary: z.object({ total: z.number(), completed: z.number() }),
          subIssues: z.object({ nodes: z.array(subIssueSchema) }),
        })
        .nullable(),
      subIssuesSummary: z.object({ total: z.number(), completed: z.number() }),
      subIssues: z.object({ nodes: z.array(subIssueSchema) }),
      blockedBy: z.object({ nodes: z.array(relatedIssueSchema) }),
      blocking: z.object({ nodes: z.array(relatedIssueSchema) }),
      issueDependenciesSummary: z.object({ totalBlockedBy: z.number(), totalBlocking: z.number() }),
      closedByPullRequestsReferences: z.object({
        nodes: z.array(
          z.object({
            number: z.number(),
            title: z.string(),
            url: z.string(),
            state: githubPullRequestStateSchema,
            isDraft: z.boolean(),
            commits: z.object({
              nodes: z.array(
                z.object({
                  commit: z.object({ statusCheckRollup: z.object({ state: githubStatusStateSchema }).nullable() }),
                }),
              ),
            }),
          }),
        ),
      }),
    }),
  }),
});
const issueDetailQuery = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { ${answeringFields} url viewerPermission issue(number: $number) {
    number title state stateReason createdAt url bodyHTML author { login }
    assignees(first: 20) { nodes { login } }
    labels(first: 20) { nodes { name color } }
    comments(last: 100) { totalCount nodes { author { login } createdAt bodyHTML } }
    parent {
      ${issueReferenceFields} subIssuesSummary { total completed }
      subIssues(first: ${relatedLimit}) { nodes { ${subIssueFields} } }
    }
    subIssuesSummary { total completed }
    subIssues(first: ${relatedLimit}) { nodes { ${subIssueFields} } }
    blockedBy(first: ${relatedLimit}) { nodes { ${relatedIssueFields} } }
    blocking(first: ${relatedLimit}) { nodes { ${relatedIssueFields} } }
    issueDependenciesSummary { totalBlockedBy totalBlocking }
    closedByPullRequestsReferences(first: ${relatedLimit}, includeClosedPrs: true) {
      nodes { number title url state isDraft commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
    }
  } }
}`;

const relatedIssue = (related: z.infer<typeof relatedIssueSchema>, path: string): RelatedIssue => ({
  ...issueReference(related),
  path: pathUnlessSameRepository(related.repository, path),
});

function subIssue(sub: z.infer<typeof subIssueSchema>, path: string): SubIssue {
  return {
    ...relatedIssue(sub, path),
    prerequisites: sub.blockedBy.nodes.map(prerequisite => ({
      ...toPrerequisiteReference(prerequisite, path),
      state: openOrClosed(prerequisite.state),
    })),
    unlistedOpenPrerequisites: countUnlistedOpenPrerequisites(
      sub.blockedBy.nodes,
      sub.issueDependenciesSummary.blockedBy,
    ),
  };
}

export async function issueDetail({ host, path }: RepositoryAt, number: number): Promise<Answered<IssueDetail>> {
  const [owner, name] = path.split('/');
  const { repository } = await graphql(host, {
    query: issueDetailQuery,
    variables: { owner, name, number },
    schema: issueDetailSchema,
  });
  const { issue } = repository;
  return {
    answeredBy: repository,
    data: {
      number: issue.number,
      title: issue.title,
      ...issueState(issue),
      createdAt: issue.createdAt,
      labels: issue.labels.nodes,
      url: issue.url,
      author: issue.author?.login ?? null,
      assignees: issue.assignees.nodes.map(assignee => assignee.login),
      body: issue.bodyHTML,
      comments: issue.comments.nodes.map(comment => ({
        author: comment.author?.login ?? null,
        createdAt: comment.createdAt,
        html: comment.bodyHTML,
      })),
      commentCount: issue.comments.totalCount,
      parent: issue.parent && {
        ...issueReference(issue.parent),
        progress: { closed: issue.parent.subIssuesSummary.completed, total: issue.parent.subIssuesSummary.total },
        subIssues: issue.parent.subIssues.nodes.map(sub => subIssue(sub, path)),
      },
      subIssues: issue.subIssues.nodes.map(sub => subIssue(sub, path)),
      subIssueProgress: { closed: issue.subIssuesSummary.completed, total: issue.subIssuesSummary.total },
      prerequisites: issue.blockedBy.nodes.map(related => relatedIssue(related, path)),
      prerequisiteTotal: issue.issueDependenciesSummary.totalBlockedBy,
      followUps: issue.blocking.nodes.map(related => relatedIssue(related, path)),
      followUpTotal: issue.issueDependenciesSummary.totalBlocking,
      closingPullRequests: issue.closedByPullRequestsReferences.nodes.map(pull => ({
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pullRequestState(pull.state, pull.isDraft),
        checks: latestChecks(pull.commits),
      })),
      links: repositoryLinks(repository.url),
      canWrite: canWrite(repository.viewerPermission),
    },
  };
}
