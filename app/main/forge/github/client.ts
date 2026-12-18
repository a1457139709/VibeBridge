import { parseJsonText } from '../../../shared/json-text';
import { z } from 'zod';
import {
  ListState,
  type ForgeError,
  type ForgeResult,
  type ListFilter,
  type ListQuery,
} from '../../../shared/forge/forge';
import { labelSchema } from './fields';
import type { GhRunner } from './gh-runner';

export class GithubFailure extends Error {
  constructor(
    readonly kind: ForgeError['kind'],
    readonly detail: string,
  ) {
    super(detail || kind);
  }
}

export async function catchAsForgeResult<T>(
  runner: GhRunner,
  host: string,
  call: () => Promise<T>,
): Promise<ForgeResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (thrown) {
    if (!(thrown instanceof GithubFailure)) throw thrown;
    return { ok: false, error: await toForgeErrorFetchingAccount(runner, host, thrown) };
  }
}

export const accountQuery = ['api', 'user', '--jq', '.login'];

async function fetchAccountIfKnown(runner: GhRunner, host: string) {
  try {
    return (await runGh(runner, host, accountQuery)).trim();
  } catch (thrown) {
    if (thrown instanceof GithubFailure) return null;
    throw thrown;
  }
}

async function toForgeErrorFetchingAccount(
  runner: GhRunner,
  host: string,
  { kind, detail }: GithubFailure,
): Promise<ForgeError> {
  if (kind === 'notInstalled') return { kind };
  if (kind === 'inaccessible') return { kind, detail, account: await fetchAccountIfKnown(runner, host) };
  return { kind, detail };
}

export async function runGh(runner: GhRunner, host: string, args: string[]): Promise<string> {
  return (await runGhForStdoutAndStderr(runner, host, args)).stdout;
}

export async function runGhForStdoutAndStderr(
  runner: GhRunner,
  host: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const { failure, stdout, stderr } = await runGhReturningFailure(runner, host, args);
  if (failure) throw failure;
  return { stdout, stderr };
}

async function runGhReturningFailure(
  runner: GhRunner,
  host: string,
  args: string[],
): Promise<{ failure: GithubFailure | null; stdout: string; stderr: string }> {
  const run = await runner.runGhProcess(args, { GH_HOST: host, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' });
  if (run.kind === 'notFound') throw new GithubFailure('notInstalled', '');
  const { code, stdout, stderr } = run;
  return { failure: code === 0 ? null : classifyFailure(code, stdout, stderr), stdout, stderr };
}

function classifyFailure(code: number | null, stdout: string, stderr: string) {
  const detail = stderr.trim() || stdout.trim();
  if (code === 4 || /\bHTTP 401\b/.test(stderr)) return new GithubFailure('loggedOut', detail);
  if (
    /\bHTTP 404\b/.test(stderr) ||
    /"type"\s*:\s*"NOT_FOUND"/.test(stdout + stderr) ||
    /^GraphQL: Could not resolve to a Repository\b/m.test(stderr)
  )
    return new GithubFailure('inaccessible', detail);
  return new GithubFailure('transient', detail);
}

export async function fetchGraphql<T>(runner: GhRunner, host: string, request: GraphqlRequest<T>): Promise<T> {
  const { failure, stdout } = await runGhReturningFailure(runner, host, buildGraphqlArgs(request));
  if (failure) throw failure;
  return parseGraphqlData(stdout, request.schema);
}

async function fetchGraphqlAllowingMissing<T>(runner: GhRunner, host: string, request: GraphqlRequest<T>): Promise<T> {
  const { failure, stdout } = await runGhReturningFailure(runner, host, buildGraphqlArgs(request));
  if (failure && !isOnlyMissingItems(stdout)) throw failure;
  return parseGraphqlData(stdout, request.schema);
}

interface GraphqlRequest<T> {
  query: string;
  variables: Record<string, string | number | undefined>;
  schema: z.ZodType<T>;
}

const buildGraphqlArgs = ({ query, variables }: GraphqlRequest<unknown>) => [
  'api',
  'graphql',
  '-f',
  `query=${query}`,
  ...Object.entries(variables).flatMap(([key, value]) =>
    value === undefined ? [] : [typeof value === 'number' ? '-F' : '-f', `${key}=${value}`],
  ),
];

const missingItemsSchema = z.object({
  data: z.record(z.string(), z.object({}).passthrough()),
  errors: z.array(z.object({ type: z.literal('NOT_FOUND'), path: z.array(z.unknown()).min(2) })).min(1),
});
const isOnlyMissingItems = (output: string) => parseJsonText(output, missingItemsSchema).success;

function parseGraphqlData<T>(output: string, schema: z.ZodType<T>): T {
  const parsed = parseJsonText(output, z.object({ data: schema }));
  if (!parsed.success) throw new GithubFailure('transient', output.trim());
  return parsed.data.data;
}

export const repositoryIdentityFields = 'databaseId nameWithOwner';
export const repositoryIdentitySchema = { databaseId: z.number(), nameWithOwner: z.string() };

export interface RepositoryAt {
  host: string;
  path: string;
}

export interface RepositoryResponse<T> {
  respondingRepository: { databaseId: number; nameWithOwner: string };
  data: T;
}

const pageSize = 25;
const labelPageSchema = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  nodes: z.array(labelSchema),
});
export const buildListPageSchema = <Node extends z.ZodType>(node: Node) =>
  z.object({
    repository: z.object({ ...repositoryIdentitySchema, labels: labelPageSchema }),
    open: z.object({ issueCount: z.number() }),
    closed: z.object({ issueCount: z.number() }),
    search: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
      nodes: z.array(node),
    }),
  });
const labelPageArguments = 'first: 100, orderBy: { field: NAME, direction: ASC }';
const labelPageFields = 'pageInfo { hasNextPage endCursor } nodes { name color }';
const labelPageQuery = `query($owner: String!, $name: String!, $after: String!) {
  repository(owner: $owner, name: $name) { labels(${labelPageArguments}, after: $after) { ${labelPageFields} } }
}`;
const laterLabelPageSchema = z.object({ repository: z.object({ labels: labelPageSchema }) });
export const buildListPageQuery = (
  nodes: string,
) => `query($owner: String!, $name: String!, $search: String!, $openSearch: String!, $closedSearch: String!, $after: String) {
  repository(owner: $owner, name: $name) { ${repositoryIdentityFields} labels(${labelPageArguments}) { ${labelPageFields} } }
  open: search(query: $openSearch, type: ISSUE, first: 0) { issueCount }
  closed: search(query: $closedSearch, type: ISSUE, first: 0) { issueCount }
  search(query: $search, type: ISSUE, first: ${pageSize}, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ${nodes} }
  }
}`;

const buildItemsByNumberQuery = (item: 'issue' | 'pullRequest', fields: string, numbers: number[]) =>
  `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${repositoryIdentityFields}
    ${numbers.map(number => `n${number}: ${item}(number: ${number}) { ${fields} }`).join('\n    ')} } }`;

interface ByNumberRequest<Node extends z.ZodType> {
  item: 'issue' | 'pullRequest';
  fields: string;
  node: Node;
  numbers: number[];
}

interface ListPageRequest<T> {
  searchType: 'issue' | 'pr';
  pageQuery: string;
  schema: z.ZodType<T>;
  query: ListQuery;
}

export async function fetchItemsByNumber<Node extends z.ZodType>(
  runner: GhRunner,
  { host, path }: RepositoryAt,
  { item, fields, node, numbers }: ByNumberRequest<Node>,
) {
  const [owner, name] = path.split('/');
  const { repository } = await fetchGraphqlAllowingMissing(runner, host, {
    query: buildItemsByNumberQuery(item, fields, numbers),
    variables: { owner, name },
    schema: z.object({ repository: z.object(repositoryIdentitySchema).catchall(node.nullable()) }),
  });
  const found: (z.infer<Node> | null | undefined)[] = numbers.map(number => repository[`n${number}`]);
  return { repository, items: found.filter((item): item is z.infer<Node> => item !== null && item !== undefined) };
}

function buildSearchQuery(path: string, searchType: 'issue' | 'pr', { search, state, labels }: ListFilter) {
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

async function fetchAllLabels(
  runner: GhRunner,
  { host, path }: RepositoryAt,
  firstPage: z.infer<typeof labelPageSchema>,
) {
  const [owner, name] = path.split('/');
  const labels = [...firstPage.nodes];
  for (let page = firstPage.pageInfo; page.hasNextPage && page.endCursor !== null;) {
    const later = await fetchGraphql(runner, host, {
      query: labelPageQuery,
      variables: { owner, name, after: page.endCursor },
      schema: laterLabelPageSchema,
    });
    labels.push(...later.repository.labels.nodes);
    page = later.repository.labels.pageInfo;
  }
  return labels;
}

export async function fetchListPage<T extends z.infer<ReturnType<typeof buildListPageSchema>>>(
  runner: GhRunner,
  repository: RepositoryAt,
  { searchType, pageQuery, schema, query }: ListPageRequest<T>,
) {
  const { filter, cursor } = query;
  const { host, path } = repository;
  const [owner, name] = path.split('/');
  const data = await fetchGraphql(runner, host, {
    query: pageQuery,
    variables: {
      owner,
      name,
      search: buildSearchQuery(path, searchType, filter),
      openSearch: buildSearchQuery(path, searchType, { ...filter, state: ListState.open }),
      closedSearch: buildSearchQuery(path, searchType, { ...filter, state: ListState.closed }),
      after: cursor ?? undefined,
    },
    schema,
  });
  const labels =
    cursor === null ? await fetchAllLabels(runner, repository, data.repository.labels) : data.repository.labels.nodes;
  return {
    data,
    frame: {
      nextCursor: data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : null,
      labels,
      counts: { open: data.open.issueCount, closed: data.closed.issueCount },
    },
  };
}
