import type { Forge, Forges } from '#packages/forge/index';
import {
  ForgeId,
  MergeMethod,
  type DirectAction,
  type ForgeError,
  type ForgeLabel,
  type ForgeResult,
  type IssueDetail,
  type ListPage,
  type ListQuery,
  type ListedIssue,
  type PullRequestDetail,
  type PullRequestSummary,
  type RepositoryReference,
} from '#packages/forge/domain';

export const forgeRequests = [
  'fetchRepositoryChoices',
  'fetchListedRepository',
  'fetchIssuePage',
  'fetchPullRequestPage',
  'fetchIssuesByNumber',
  'fetchPullRequestsByNumber',
  'fetchIssueDetail',
  'fetchPullRequestDetail',
  'performDirectAction',
] as const satisfies readonly (keyof Forge)[];
export type ForgeRequest = (typeof forgeRequests)[number];

export const forgeErrors: ForgeError[] = [
  { kind: 'notInstalled' },
  { kind: 'loggedOut', detail: 'Signed out of the forge' },
  { kind: 'inaccessible', detail: 'The repository cannot be reached', account: 'octo' },
  { kind: 'transient', detail: 'The forge timed out' },
];

export interface ForgeRequestAsked {
  request: ForgeRequest;
  repository: RepositoryReference | null;
  asked: unknown;
}

export interface ForgeRequestRecord extends ForgeRequestAsked {
  answersGivenBefore: number;
}

export interface FakeRepository {
  id: string;
  path: string;
}

export interface FakeForgeContent {
  account?: string;
  repositories?: FakeRepository[];
  origins?: Record<string, string>;
  issues?: ListedIssue[];
  pullRequests?: PullRequestSummary[];
}

export const fakeHost = 'github.com';
export const boundRepository: FakeRepository = { id: '7001', path: 'octo/tools' };
export const onDay = (day: number) => new Date(Date.UTC(2026, 0, 1 + day)).toISOString();
const pageSize = 25;

export const listedIssue = (number: number, extra: Partial<ListedIssue> = {}): ListedIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  closedAs: null,
  createdAt: onDay(number),
  url: `https://${fakeHost}/${boundRepository.path}/issues/${number}`,
  labels: [],
  openPrerequisites: [],
  unlistedOpenPrerequisiteCount: 0,
  parentNumber: null,
  subIssues: { closed: 0, total: 0, issues: [], unlistedCount: 0 },
  ...extra,
});

export const pullRequestSummary = (number: number, extra: Partial<PullRequestSummary> = {}): PullRequestSummary => ({
  number,
  title: `Change ${number}`,
  state: 'open',
  createdAt: onDay(number),
  author: 'octo',
  checks: 'none',
  labels: [],
  ...extra,
});

export const toRepositoryReference = ({ id, path }: FakeRepository): RepositoryReference => ({
  forgeId: ForgeId.github,
  host: fakeHost,
  id,
  path,
});
export const binding = toRepositoryReference(boundRepository);

export class FakeForge implements Forge {
  readonly id = ForgeId.github;
  readonly defaultHost = fakeHost;
  readonly description = {
    forge: { name: 'Fake forge', cli: 'fake-forge', installUrl: 'https://forge.example', loginCommand: 'forge login' },
    capabilities: {
      subIssues: true,
      prerequisites: true,
      requiredChecks: true,
      mergeQueue: false,
      mergeMethods: [MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase],
    },
  };
  account: string;
  repositories: FakeRepository[];
  origins: Record<string, string>;
  issues: ListedIssue[];
  pullRequests: PullRequestSummary[];
  readonly requests: ForgeRequestRecord[] = [];
  answersGiven = 0;
  readonly directActions: { repository: RepositoryReference; action: DirectAction }[] = [];
  private failures = new Map<ForgeRequest, ForgeError | Error>();
  private held: { remaining: number; release: Promise<void> } | null = null;
  private waiters: { count: number; wake: () => void }[] = [];

  constructor(content: FakeForgeContent = {}) {
    this.account = content.account ?? 'octo';
    this.repositories = content.repositories ?? [boundRepository];
    this.origins = content.origins ?? {};
    this.issues = content.issues ?? [];
    this.pullRequests = content.pullRequests ?? [];
  }

  fail(error: ForgeError, ...requests: ForgeRequest[]) {
    for (const request of requests.length ? requests : forgeRequests) this.failures.set(request, error);
  }
  throwFrom(thrown: Error, ...requests: ForgeRequest[]) {
    for (const request of requests.length ? requests : forgeRequests) this.failures.set(request, thrown);
  }
  holdNextAnswers(count: number) {
    let open = () => {};
    const release = new Promise<void>(resolve => (open = resolve));
    this.held = { remaining: count, release };
    return open;
  }
  untilAsked(count: number) {
    return new Promise<void>(wake => {
      if (this.requests.length >= count) wake();
      else this.waiters.push({ count, wake });
    });
  }

  private answer<Value>(asking: ForgeRequestAsked, respond: () => ForgeResult<Value>): Promise<ForgeResult<Value>> {
    this.requests.push({ ...asking, answersGivenBefore: this.answersGiven });
    for (const waiter of this.waiters.filter(item => this.requests.length >= item.count)) {
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.wake();
    }
    const answering = this.respondAfterHold(asking.request, respond);
    const countAnswer = () => {
      this.answersGiven += 1;
    };
    answering.then(countAnswer, countAnswer);
    return answering;
  }
  private async respondAfterHold<Value>(
    request: ForgeRequest,
    respond: () => ForgeResult<Value>,
  ): Promise<ForgeResult<Value>> {
    const held = this.held;
    if (held) {
      held.remaining -= 1;
      if (held.remaining === 0) this.held = null;
      await held.release;
    }
    const failure = this.failures.get(request);
    if (failure instanceof Error) throw failure;
    if (failure) return { ok: false, error: failure };
    return structuredClone(respond());
  }
  private findRepository(id: string) {
    return this.repositories.find(item => item.id === id) ?? null;
  }
  private answerFromRepository<Value>(
    asking: ForgeRequestAsked & { repository: RepositoryReference },
    respond: () => Value,
  ) {
    const { repository } = asking;
    return this.answer<Value>(asking, () =>
      this.findRepository(repository.id)
        ? { ok: true, value: respond() }
        : {
            ok: false,
            error: { kind: 'inaccessible', detail: `${repository.path} cannot be found`, account: this.account },
          },
    );
  }

  fetchRepositoryChoices(host: string, originUrl: string | null) {
    return this.answer({ request: 'fetchRepositoryChoices', repository: null, asked: { host, originUrl } }, () => {
      const repositories = this.repositories.map(toRepositoryReference);
      const originPath = originUrl === null ? undefined : this.origins[originUrl];
      return {
        ok: true,
        value: {
          account: this.account,
          repositories,
          origin: repositories.find(item => item.path === originPath) ?? null,
        },
      };
    });
  }
  fetchListedRepository(repository: RepositoryReference) {
    return this.answer({ request: 'fetchListedRepository', repository, asked: null }, () => {
      const listed = this.findRepository(repository.id);
      return { ok: true, value: listed && toRepositoryReference(listed) };
    });
  }
  chooseCurrentRepository(repository: RepositoryReference) {
    const current = this.findRepository(repository.id);
    return current ? { ...repository, path: current.path } : repository;
  }
  buildIssueUrl(repository: RepositoryReference, number: number) {
    return `https://${repository.host}/${this.chooseCurrentRepository(repository).path}/issues/${number}`;
  }
  fetchIssuePage(repository: RepositoryReference, query: ListQuery) {
    return this.answerFromRepository({ request: 'fetchIssuePage', repository, asked: query }, () =>
      buildPage(this.issues, query, issue => issue.state),
    );
  }
  fetchPullRequestPage(repository: RepositoryReference, query: ListQuery) {
    return this.answerFromRepository({ request: 'fetchPullRequestPage', repository, asked: query }, () =>
      buildPage(this.pullRequests, query, pull =>
        pull.state === 'open' || pull.state === 'draft' ? 'open' : 'closed',
      ),
    );
  }
  fetchIssuesByNumber(repository: RepositoryReference, numbers: number[]) {
    return this.answerFromRepository({ request: 'fetchIssuesByNumber', repository, asked: numbers }, () =>
      this.issues.filter(issue => numbers.includes(issue.number)),
    );
  }
  fetchPullRequestsByNumber(repository: RepositoryReference, numbers: number[]) {
    return this.answerFromRepository({ request: 'fetchPullRequestsByNumber', repository, asked: numbers }, () =>
      this.pullRequests.filter(pull => numbers.includes(pull.number)),
    );
  }
  fetchIssueDetail(repository: RepositoryReference, number: number) {
    return this.answer<IssueDetail>({ request: 'fetchIssueDetail', repository, asked: number }, () => {
      const issue = this.issues.find(item => item.number === number);
      if (!issue || !this.findRepository(repository.id)) return this.toMissingItemFailure(repository, number);
      return { ok: true, value: this.toIssueDetail(repository, issue) };
    });
  }
  fetchPullRequestDetail(repository: RepositoryReference, number: number) {
    return this.answer<PullRequestDetail>({ request: 'fetchPullRequestDetail', repository, asked: number }, () => {
      const pull = this.pullRequests.find(item => item.number === number);
      if (!pull || !this.findRepository(repository.id)) return this.toMissingItemFailure(repository, number);
      return { ok: true, value: this.toPullRequestDetail(repository, pull) };
    });
  }
  performDirectAction(repository: RepositoryReference, action: DirectAction) {
    return this.answerFromRepository({ request: 'performDirectAction', repository, asked: action }, () => {
      this.directActions.push({ repository, action });
      this.applyDirectAction(action);
      return `${action.kind} ${this.chooseCurrentRepository(repository).path}#${action.number}`;
    });
  }

  private toMissingItemFailure(repository: RepositoryReference, number: number): ForgeResult<never> {
    return {
      ok: false,
      error: { kind: 'inaccessible', detail: `${repository.path}#${number} cannot be found`, account: this.account },
    };
  }
  private applyDirectAction(action: DirectAction) {
    const issue = this.issues.find(item => item.number === action.number);
    const pull = this.pullRequests.find(item => item.number === action.number);
    if (action.kind === 'closeIssue' && issue) Object.assign(issue, { state: 'closed', closedAs: action.reason });
    if (action.kind === 'reopenIssue' && issue) Object.assign(issue, { state: 'open', closedAs: null });
    if (action.kind === 'merge' && pull) pull.state = 'merged';
    if (action.kind === 'closePullRequest' && pull) pull.state = 'closed';
    if (action.kind === 'reopenPullRequest' && pull) pull.state = 'open';
  }
  private buildLinks(repository: RepositoryReference) {
    const at = `https://${repository.host}/${this.chooseCurrentRepository(repository).path}`;
    return { issuePrefix: `${at}/issues/`, pullRequestPrefix: `${at}/pull/` };
  }
  private toIssueDetail(repository: RepositoryReference, issue: ListedIssue): IssueDetail {
    return {
      number: issue.number,
      title: issue.title,
      state: issue.state,
      closedAs: issue.closedAs,
      createdAt: issue.createdAt,
      labels: issue.labels,
      url: this.buildIssueUrl(repository, issue.number),
      author: this.account,
      assignees: [],
      body: '',
      comments: [],
      commentCount: 0,
      parent: null,
      subIssues: [],
      subIssueProgress: { closed: 0, total: 0 },
      prerequisites: [],
      prerequisiteCount: 0,
      followUps: [],
      followUpCount: 0,
      closingPullRequests: [],
      links: this.buildLinks(repository),
      canWrite: true,
    };
  }
  private toPullRequestDetail(repository: RepositoryReference, pull: PullRequestSummary): PullRequestDetail {
    const links = this.buildLinks(repository);
    const url = `${links.pullRequestPrefix}${pull.number}`;
    return {
      number: pull.number,
      title: pull.title,
      state: pull.state,
      createdAt: pull.createdAt,
      author: pull.author,
      labels: pull.labels,
      url,
      changesUrl: `${url}/files`,
      head: `change-${pull.number}`,
      base: 'main',
      body: '',
      timeline: [],
      earlierEntryCount: 0,
      closingIssues: [],
      links,
      reviewDecision: null,
      checks: { state: null, counts: [], total: 0, url: `${url}/checks`, listedChecks: [] },
      mergeState: null,
      mergeOptions: {
        methods: [...this.description.capabilities.mergeMethods],
        defaultMethod: 'merge',
        queueEnabled: false,
      },
      canWrite: true,
    };
  }
}

function buildPage<Item extends { title: string; createdAt: string; labels: ForgeLabel[] }>(
  items: Item[],
  { filter, cursor }: ListQuery,
  toListState: (item: Item) => 'open' | 'closed',
): ListPage<Item> {
  const matching = items
    .filter(item => item.title.includes(filter.search))
    .filter(item => filter.labels.every(name => item.labels.some(label => label.name === name)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const listed = matching.filter(item => toListState(item) === filter.state);
  const start = cursor === null ? 0 : Number(cursor);
  const end = start + pageSize;
  const labels = new Map(items.flatMap(item => item.labels).map(label => [label.name, label]));
  return {
    items: listed.slice(start, end),
    nextCursor: end < listed.length ? String(end) : null,
    labels: [...labels.values()],
    counts: {
      open: matching.filter(item => toListState(item) === 'open').length,
      closed: matching.filter(item => toListState(item) === 'closed').length,
    },
  };
}

export function createFakeForges(content: FakeForgeContent = {}) {
  const forge = new FakeForge(content);
  const forges: Forges = { github: forge };
  return { forge, forges };
}
