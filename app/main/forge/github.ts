import { z } from 'zod';
import {
  CloseReason,
  ForgeId,
  ListState,
  MergeMethod,
  type ChecksConclusion,
  type DirectAction,
  type ListFilter,
  type ListQuery,
  type IssueSummary,
  type ListedIssue,
  type PullRequestSummary,
} from '../../shared/forge/forge';
import { DetailItemKind } from '../../shared/forge/sidebar-data';
import type { Forge } from './forge';
import { gh, ghOutput, graphql, graphqlAllowingMissing } from './github-cli';
import {
  GithubIssueState,
  githubPullRequestStateSchema,
  githubStatusStateSchema,
  latestChecks,
  issueReference,
  issueReferenceFields,
  issueReferenceSchema,
  issueState,
  issueStateFields,
  labelSchema,
  loginSchema,
  pullRequestState,
  relatedLimit,
  repositoryLinks,
  canWrite,
  viewerPermission,
  blockerFields,
  blockerReference,
  blockerSchema,
  repositorySchema,
  samePath,
  unlistedOpenBlockers,
} from './github-fields';
import { answeringFields, answeringSchema, RepositoryLocations, type RepositoryAt } from './github-location';
import { issueDetail } from './github-issue';
import { fetchPullRequestDetail } from './github-pull-request';

const pageSize = 25;
const issueSchema = z.object({
  number: z.number(),
  title: z.string(),
  ...issueStateFields,
  createdAt: z.string(),
  labels: z.object({ nodes: z.array(labelSchema) }),
  repository: repositorySchema,
  blockedBy: z.object({ nodes: z.array(blockerSchema) }),
  issueDependenciesSummary: z.object({ blockedBy: z.number() }),
});
const labelPageSchema = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(labelSchema),
});
const listPageSchema = <Node extends z.ZodType>(node: Node) =>
  z.object({
    repository: z.object({ ...answeringSchema, labels: labelPageSchema }),
    open: z.object({ issueCount: z.number() }),
    closed: z.object({ issueCount: z.number() }),
    search: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
      nodes: z.array(node),
    }),
  });
const listedIssueSchema = issueSchema.extend({
  url: z.string(),
  parent: z.object({ number: z.number(), repository: repositorySchema }).nullable(),
  subIssuesSummary: z.object({ total: z.number(), completed: z.number() }),
  subIssues: z.object({ nodes: z.array(issueSchema) }),
});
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
const issuePageSchema = listPageSchema(listedIssueSchema);
const pullRequestPageSchema = listPageSchema(listedPullRequestSchema);
const issueFields = `number title state stateReason createdAt labels(first: 20) { nodes { name color } } repository { nameWithOwner }
      blockedBy(first: 20) { nodes { ${blockerFields} } } issueDependenciesSummary { blockedBy }`;
const labelPageArguments = 'first: 100, orderBy: { field: NAME, direction: ASC }';
const labelPageFields = 'pageInfo { hasNextPage endCursor } nodes { name color }';
const labelPageQuery = `query($owner: String!, $name: String!, $after: String!) {
  repository(owner: $owner, name: $name) { labels(${labelPageArguments}, after: $after) { ${labelPageFields} } }
}`;
const laterLabelPageSchema = z.object({ repository: z.object({ labels: labelPageSchema }) });
const listPageQuery = (
  nodes: string,
) => `query($owner: String!, $name: String!, $search: String!, $openSearch: String!, $closedSearch: String!, $after: String) {
  repository(owner: $owner, name: $name) { ${answeringFields} labels(${labelPageArguments}) { ${labelPageFields} } }
  open: search(query: $openSearch, type: ISSUE, first: 0) { issueCount }
  closed: search(query: $closedSearch, type: ISSUE, first: 0) { issueCount }
  search(query: $search, type: ISSUE, first: ${pageSize}, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ${nodes} }
  }
}`;
const listedIssueFields = `${issueFields} url
      parent { number repository { nameWithOwner } }
      subIssuesSummary { total completed }
      subIssues(first: ${relatedLimit}) { nodes { ${issueFields} } }`;
const listedPullRequestFields = `number title state isDraft createdAt author { login }
      labels(first: 20) { nodes { name color } }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;
const issuePageQuery = listPageQuery(`... on Issue { ${listedIssueFields} }`);
const pullRequestPageQuery = listPageQuery(`... on PullRequest { ${listedPullRequestFields} }`);

const byNumberQuery = (item: 'issue' | 'pullRequest', fields: string, numbers: number[]) =>
  `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${answeringFields}
    ${numbers.map(number => `n${number}: ${item}(number: ${number}) { ${fields} }`).join('\n    ')} } }`;
const byNumberSchema = <Node extends z.ZodType>(node: Node) =>
  z.object({ repository: z.object(answeringSchema).catchall(node.nullable()) });

function issueSummary(issue: z.infer<typeof issueSchema>, path: string): IssueSummary {
  return {
    number: issue.number,
    title: issue.title,
    ...issueState(issue),
    createdAt: issue.createdAt,
    labels: issue.labels.nodes,
    blockedBy: issue.blockedBy.nodes
      .filter(blocker => blocker.state === GithubIssueState.OPEN)
      .map(blocker => blockerReference(blocker, path)),
    unlistedBlockers: unlistedOpenBlockers(issue.blockedBy.nodes, issue.issueDependenciesSummary.blockedBy),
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

const listedPullRequest = (pull: z.infer<typeof listedPullRequestSchema>): PullRequestSummary => ({
  number: pull.number,
  title: pull.title,
  state: pullRequestState(pull.state, pull.isDraft),
  createdAt: pull.createdAt,
  author: pull.author?.login ?? null,
  checks: latestChecks(pull.commits),
  labels: pull.labels.nodes,
});

interface ByNumberRequest<Node extends z.ZodType> {
  item: 'issue' | 'pullRequest';
  fields: string;
  node: Node;
}

interface ListPageRequest<T> {
  searchType: 'issue' | 'pr';
  pageQuery: string;
  schema: z.ZodType<T>;
}

async function byNumber<Node extends z.ZodType>(
  { host, path }: RepositoryAt,
  { item, fields, node }: ByNumberRequest<Node>,
  numbers: number[],
) {
  const [owner, name] = path.split('/');
  const { repository } = await graphqlAllowingMissing(host, {
    query: byNumberQuery(item, fields, numbers),
    variables: { owner, name },
    schema: byNumberSchema(node),
  });
  const found: (z.infer<Node> | null | undefined)[] = numbers.map(number => repository[`n${number}`]);
  return { repository, items: found.filter((item): item is z.infer<Node> => item !== null && item !== undefined) };
}

function listSearch(path: string, searchType: 'issue' | 'pr', { search, state, labels }: ListFilter) {
  const quote = (text: string) => `"${text.replace(/"/g, '')}"`;
  const term = search.trim();
  const words = /^#?\d+$/.test(term)
    ? [term.replace('#', '')]
    : term
      ? [...term.split(/\s+/).map(quote), 'in:title']
      : [];
  return [
    `repo:${path}`,
    `is:${searchType}`,
    `is:${state}`,
    'sort:created-desc',
    ...labels.map(label => `label:${quote(label)}`),
    ...words,
  ].join(' ');
}

async function allLabels({ host, path }: RepositoryAt, firstPage: z.infer<typeof labelPageSchema>) {
  const [owner, name] = path.split('/');
  const labels = [...firstPage.nodes];
  for (let page = firstPage.pageInfo; page.hasNextPage && page.endCursor !== null;) {
    const later = await graphql(host, {
      query: labelPageQuery,
      variables: { owner, name, after: page.endCursor },
      schema: laterLabelPageSchema,
    });
    labels.push(...later.repository.labels.nodes);
    page = later.repository.labels.pageInfo;
  }
  return labels;
}

async function listPage<T extends z.infer<ReturnType<typeof listPageSchema>>>(
  repository: RepositoryAt,
  { searchType, pageQuery, schema }: ListPageRequest<T>,
  { filter, cursor }: ListQuery,
) {
  const { host, path } = repository;
  const [owner, name] = path.split('/');
  const data = await graphql(host, {
    query: pageQuery,
    variables: {
      owner,
      name,
      search: listSearch(path, searchType, filter),
      openSearch: listSearch(path, searchType, { ...filter, state: ListState.open }),
      closedSearch: listSearch(path, searchType, { ...filter, state: ListState.closed }),
      after: cursor ?? undefined,
    },
    schema,
  });
  const labels = cursor === null ? await allLabels(repository, data.repository.labels) : data.repository.labels.nodes;
  return {
    data,
    frame: {
      nextCursor: data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : null,
      labels,
      counts: { open: data.open.issueCount, closed: data.closed.issueCount },
    },
  };
}

const actionArgs = (action: DirectAction): string[] => {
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
    case 'merge':
      return ['pr', 'merge', number, `--${action.method}`];
    case 'closePullRequest':
      return ['pr', 'close', number];
    case 'reopenPullRequest':
      return ['pr', 'reopen', number];
  }
};

const outputLines = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createGithub(): Forge {
  const locations = new RepositoryLocations();
  return {
    id: ForgeId.github,
    defaultHost: 'github.com',
    presentation: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
    capabilities: {
      subIssues: true,
      blocking: true,
      requiredChecks: true,
      mergeQueue: true,
      mergeMethods: [MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase],
    },
    async account(host) {
      return (await gh(host, ['api', 'user', '--jq', '.login'])).trim();
    },
    async repositories(host) {
      return outputLines(
        await gh(host, [
          'api',
          '--paginate',
          'user/repos?affiliation=owner,collaborator,organization_member&per_page=100',
          '--jq',
          '.[] | "\\(.id) \\(.full_name)"',
        ]),
      ).map(line => {
        const [id, path] = line.split(' ');
        return { id, path };
      });
    },
    remotePath(host, url) {
      const at = escapeRegExp(host);
      const match = url
        .trim()
        .match(
          new RegExp(
            `^(?:(?:https?|ssh|git)://(?:[^@/]+@)?${at}(?::\\d+)?/|[^@/\\s]+@${at}:)([^/\\s]+/[^/\\s]+?)(?:\\.git)?/?$`,
            'i',
          ),
        );
      return match?.[1] ?? null;
    },
    issueUrl(repository, number) {
      return `https://${repository.host}/${locations.currentPath(repository)}/issues/${number}`;
    },
    currentPath(repository) {
      return locations.currentPath(repository);
    },
    matchListedPath(path, paths) {
      return paths.find(listed => samePath(listed, path)) ?? null;
    },
    issues(repository, query) {
      return locations.readLocated(repository, async at => {
        const { data, frame } = await listPage(
          at,
          { searchType: 'issue', pageQuery: issuePageQuery, schema: issuePageSchema },
          query,
        );
        return {
          answeredBy: data.repository,
          data: { items: data.search.nodes.map(issue => listedIssue(issue, at.path)), ...frame },
        };
      });
    },
    pullRequests(repository, query) {
      return locations.readLocated(repository, async at => {
        const { data, frame } = await listPage(
          at,
          { searchType: 'pr', pageQuery: pullRequestPageQuery, schema: pullRequestPageSchema },
          query,
        );
        return { answeredBy: data.repository, data: { items: data.search.nodes.map(listedPullRequest), ...frame } };
      });
    },
    issuesByNumber(repository, numbers) {
      return locations.readLocated(repository, async at => {
        const read = await byNumber(
          at,
          { item: DetailItemKind.issue, fields: listedIssueFields, node: listedIssueSchema },
          numbers,
        );
        return { answeredBy: read.repository, data: read.items.map(issue => listedIssue(issue, at.path)) };
      });
    },
    pullRequestsByNumber(repository, numbers) {
      return locations.readLocated(repository, async at => {
        const read = await byNumber(
          at,
          { item: DetailItemKind.pullRequest, fields: listedPullRequestFields, node: listedPullRequestSchema },
          numbers,
        );
        return { answeredBy: read.repository, data: read.items.map(listedPullRequest) };
      });
    },
    issue(repository, number) {
      return locations.readLocated(repository, at => issueDetail(at, number));
    },
    pullRequest(repository, number) {
      return locations.readLocated(repository, at => fetchPullRequestDetail(at, number));
    },
    act(repository, action) {
      return locations.writeLocated(repository, async ({ host, path }) => {
        const { stdout, stderr } = await ghOutput(host, [...actionArgs(action), '--repo', path]);
        return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      });
    },
  };
}
