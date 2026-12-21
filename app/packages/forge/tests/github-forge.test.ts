import test from 'node:test';
import assert from 'node:assert/strict';
import { CloseReason, ListState, MergeMethod, type DirectAction, type ForgeError } from '../contract';
import type { Forge, GhRunner } from '../main';
import type { GhIssue, GhPullRequest, GhState } from '../../../../tests/fixtures/fake-github.cjs';
import {
  binding,
  createGithubForge,
  createMemoryGh,
  createMemoryGithubForge,
  firstPageQuery,
  githubRepository,
} from './memory-gh';

const listed: GhState = {
  account: 'octo',
  repositories: [
    { id: 7001, path: 'octo/tools' },
    { id: 7002, path: 'Octo/VibeBridge' },
  ],
};

test('the repositories to bind carry the account, every listed repository, and the one origin points at in its listed spelling', async () => {
  const { forge } = createMemoryGithubForge(listed);
  assert.deepEqual(await forge.fetchRepositoryChoices('github.com', 'git@github.com:octo/vibebridge.git'), {
    ok: true,
    value: {
      account: 'octo',
      repositories: [githubRepository('octo/tools', '7001'), githubRepository('Octo/VibeBridge', '7002')],
      origin: githubRepository('Octo/VibeBridge', '7002'),
    },
  });
});

for (const [where, originUrl] of [
  ['there is no origin', null],
  ['origin points at another host', 'git@gitlab.com:octo/tools.git'],
  ['origin points at a repository the list does not show', 'https://github.com/acme/forge.git'],
] as const) {
  test(`the repositories to bind offer no origin when ${where}`, async () => {
    const choices = await createMemoryGithubForge(listed).forge.fetchRepositoryChoices('github.com', originUrl);
    assert.ok(choices.ok);
    assert.equal(choices.value.origin, null);
  });
}

test('gh runs against the host of the repository asked about, with prompts and update notices off', async () => {
  const { gh, forge } = createMemoryGithubForge(listed);
  await forge.fetchRepositoryChoices('ghe.example.com', null);
  const environment = { GH_HOST: 'ghe.example.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' };
  assert.deepEqual(
    gh.takeCalls().map(call => call.environment),
    [environment, environment],
  );
});

test('a listed repository is found by its ID at its listed path, and an unlisted one is null', async () => {
  const { forge } = createMemoryGithubForge(listed);
  assert.deepEqual(await forge.fetchListedRepository(githubRepository('someone/else', '7001')), {
    ok: true,
    value: githubRepository('octo/tools', '7001'),
  });
  assert.deepEqual(await forge.fetchListedRepository(githubRepository('octo/tools', '9999')), {
    ok: true,
    value: null,
  });
});

test('an issue list page searches open issues newest first and pages on with the cursor it returned', async () => {
  const issues = Array.from({ length: 30 }, (_, index) => ({
    number: index + 1,
    title: `Issue ${index + 1}`,
    state: 'OPEN' as const,
    createdAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
    labels: [],
  }));
  const { forge } = createMemoryGithubForge({ ...listed, issues });
  const first = await forge.fetchIssuePage(binding, firstPageQuery());
  assert.ok(first.ok);
  assert.deepEqual(
    first.value.items.map(issue => issue.number),
    issues
      .map(issue => issue.number)
      .reverse()
      .slice(0, 25),
  );
  assert.deepEqual(first.value.counts, { open: 30, closed: 0 });
  assert.notEqual(first.value.nextCursor, null);
  const next = await forge.fetchIssuePage(binding, { ...firstPageQuery(), cursor: first.value.nextCursor });
  assert.ok(next.ok);
  assert.deepEqual(
    next.value.items.map(issue => issue.number),
    [5, 4, 3, 2, 1],
  );
  assert.equal(next.value.nextCursor, null);
});

test("a first list page carries every one of the repository's labels, fetched page by page", async () => {
  const labels = Array.from({ length: 230 }, (_, index) => ({ name: `label-${index}`, color: 'ededed' }));
  const { forge } = createMemoryGithubForge({ ...listed, labels });
  const page = await forge.fetchPullRequestPage(binding, firstPageQuery());
  assert.ok(page.ok);
  assert.deepEqual(page.value.labels, labels);
});

test("a repository's current path in memory is known once a read located it, asking gh nothing more", async () => {
  const moved = githubRepository('octo/moved', '8001');
  const { gh, forge } = createMemoryGithubForge({
    account: 'octo',
    repositories: [{ id: 8001, path: 'octo/moved-x' }],
  });
  assert.deepEqual(forge.chooseCurrentRepository(moved), moved, 'the bound path stands before a read');
  await forge.fetchIssuePage(moved, firstPageQuery());
  gh.takeCalls();
  assert.deepEqual(forge.chooseCurrentRepository(moved), { ...moved, path: 'octo/moved-x' });
  assert.deepEqual(forge.buildIssueUrl(moved, 3), 'https://github.com/octo/moved-x/issues/3');
  assert.deepEqual(gh.takeCalls(), []);
});

test('a current path one GitHub adapter located is unknown to another, which reads at the bound path', async () => {
  const moved = githubRepository('octo/moved', '8001');
  const state: GhState = { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] };
  await createMemoryGithubForge(state).forge.fetchIssuePage(moved, firstPageQuery());
  assert.deepEqual(createMemoryGithubForge(state).forge.chooseCurrentRepository(moved), moved);
});

test("a forge's description names it and declares its capabilities", () => {
  assert.deepEqual(createMemoryGithubForge(listed).forge.description, {
    forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
    capabilities: {
      subIssues: true,
      prerequisites: true,
      requiredChecks: true,
      mergeQueue: true,
      mergeMethods: ['merge', 'squash', 'rebase'],
    },
  });
});

const gone = githubRepository('octo/gone', '9001');
const notResolved = "GraphQL: Could not resolve to a Repository with the name 'octo/gone'. (repository)";
const notFoundById = 'gh: Not Found (HTTP 404)\nHTTP 404: Not Found (https://api.github.com/repositories/9001)';
const calls: [string, (forge: Forge) => Promise<unknown>, string][] = [
  ['an issue page', forge => forge.fetchIssuePage(gone, firstPageQuery()), notResolved],
  ['a pull request page', forge => forge.fetchPullRequestPage(gone, firstPageQuery()), notResolved],
  ['issues by number', forge => forge.fetchIssuesByNumber(gone, [3]), notResolved],
  ['pull requests by number', forge => forge.fetchPullRequestsByNumber(gone, [4]), notResolved],
  ['an issue', forge => forge.fetchIssueDetail(gone, 3), notResolved],
  ['a pull request', forge => forge.fetchPullRequestDetail(gone, 4), notResolved],
  ['a direct action', forge => forge.runDirectAction(gone, { kind: 'reopenIssue', number: 3 }), notFoundById],
];
for (const [call, ask, detail] of calls) {
  test(`${call} of an inaccessible repository carries the signed-in account`, async () => {
    assert.deepEqual(await ask(createMemoryGithubForge(listed).forge), {
      ok: false,
      error: { kind: 'inaccessible', detail, account: 'octo' },
    });
  });
}

const graphqlMissing = JSON.stringify({
  errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository' }],
});
const failures: [string, NonNullable<GhState['failure']>, ForgeError][] = [
  [
    'exit code 4',
    { code: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' },
    { kind: 'loggedOut', detail: 'To get started with GitHub CLI, please run:  gh auth login' },
  ],
  [
    'HTTP 401',
    { code: 1, stderr: 'HTTP 401: Bad credentials (https://api.github.com/graphql)\n' },
    { kind: 'loggedOut', detail: 'HTTP 401: Bad credentials (https://api.github.com/graphql)' },
  ],
  [
    'HTTP 404',
    { code: 1, stderr: 'HTTP 404: Not Found\n' },
    { kind: 'inaccessible', detail: 'HTTP 404: Not Found', account: null },
  ],
  [
    'a NOT_FOUND error on stdout',
    { code: 1, stdout: graphqlMissing },
    { kind: 'inaccessible', detail: graphqlMissing, account: null },
  ],
  [
    'a repository GraphQL cannot resolve',
    { code: 1, stderr: 'GraphQL: Could not resolve to a Repository with the name x (repository)\n' },
    {
      kind: 'inaccessible',
      detail: 'GraphQL: Could not resolve to a Repository with the name x (repository)',
      account: null,
    },
  ],
  [
    'any other exit',
    { code: 1, stderr: 'HTTP 403: API rate limit exceeded 原样\n' },
    { kind: 'transient', detail: 'HTTP 403: API rate limit exceeded 原样' },
  ],
];
for (const [cause, failure, error] of failures) {
  test(`gh failing with ${cause} fails the read as ${error.kind}, carrying the forge text unchanged`, async () => {
    assert.deepEqual(
      await createMemoryGithubForge({ ...listed, failure }).forge.fetchIssuePage(binding, firstPageQuery()),
      {
        ok: false,
        error,
      },
    );
  });
}

test('gh answering a read with output that is not the expected data fails it as transient', async () => {
  const runner: GhRunner = {
    runGhProcess: async () => ({ kind: 'exited', code: 0, stdout: 'not json', stderr: '' }),
  };
  assert.deepEqual(await createGithubForge(runner).fetchIssueDetail(binding, 3), {
    ok: false,
    error: { kind: 'transient', detail: 'not json' },
  });
});

test('a forge CLI that is not installed fails with no detail', async () => {
  const { gh, forge } = createMemoryGithubForge(listed);
  gh.uninstall();
  assert.deepEqual(await forge.fetchIssuePage(gone, firstPageQuery()), { ok: false, error: { kind: 'notInstalled' } });
});

const programBug = new TypeError('a program bug');
function breakGh(asked: (args: readonly string[]) => boolean) {
  const { runner } = createMemoryGh(listed);
  return createGithubForge({
    runGhProcess: async (args, environment) =>
      asked(args) ? Promise.reject(programBug) : runner.runGhProcess(args, environment),
  });
}

test('an error gh does not name rejects the read instead of passing as a failure', async () => {
  await assert.rejects(breakGh(() => true).fetchIssuePage(gone, firstPageQuery()), programBug);
});

test('an error gh does not name while looking up the account rejects the read', async () => {
  await assert.rejects(breakGh(args => args.includes('user')).fetchIssueDetail(gone, 3), programBug);
});

const ghIssue = (number: number, extra: Partial<GhIssue> = {}): GhIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'OPEN',
  createdAt: `2026-01-${String(number).padStart(2, '0')}T00:00:00Z`,
  labels: [],
  ...extra,
});
const ghPullRequest = (number: number, extra: Partial<GhPullRequest> = {}): GhPullRequest => ({
  number,
  title: `Change ${number}`,
  state: 'OPEN',
  createdAt: `2026-01-${String(number).padStart(2, '0')}T00:00:00Z`,
  labels: [],
  ...extra,
});

test('closing an issue as completed or not planned and reopening it carry back the gh text, and the issue reads back changed', async () => {
  const { forge } = createMemoryGithubForge({ ...listed, issues: [ghIssue(3), ghIssue(4)] });
  const read = async (number: number) => {
    const result = await forge.fetchIssueDetail(binding, number);
    assert.ok(result.ok);
    return [result.value.state, result.value.closedAs];
  };
  assert.deepEqual(
    await forge.runDirectAction(binding, { kind: 'closeIssue', number: 3, reason: CloseReason.completed }),
    {
      ok: true,
      value: '✓ Closed issue octo/tools#3 (Issue 3)',
    },
  );
  assert.deepEqual(await read(3), ['closed', 'completed']);
  assert.deepEqual(
    await forge.runDirectAction(binding, { kind: 'closeIssue', number: 4, reason: CloseReason.notPlanned }),
    {
      ok: true,
      value: '✓ Closed issue octo/tools#4 (Issue 4)',
    },
  );
  assert.deepEqual(await read(4), ['closed', 'notPlanned']);
  assert.deepEqual(await forge.runDirectAction(binding, { kind: 'reopenIssue', number: 3 }), {
    ok: true,
    value: '✓ Reopened issue octo/tools#3 (Issue 3)',
  });
  assert.deepEqual(await read(3), ['open', null]);
});

test('merging with a method, closing and reopening a pull request carry back the gh text, and the pull request reads back changed', async () => {
  const { forge } = createMemoryGithubForge({ ...listed, pullRequests: [ghPullRequest(12), ghPullRequest(13)] });
  const read = async (number: number) => {
    const result = await forge.fetchPullRequestDetail(binding, number);
    assert.ok(result.ok);
    return result.value.state;
  };
  assert.deepEqual(await forge.runDirectAction(binding, { kind: 'closePullRequest', number: 13 }), {
    ok: true,
    value: '✓ Closed pull request octo/tools#13 (Change 13)',
  });
  assert.equal(await read(13), 'closed');
  assert.deepEqual(await forge.runDirectAction(binding, { kind: 'reopenPullRequest', number: 13 }), {
    ok: true,
    value: '✓ Reopened pull request octo/tools#13 (Change 13)',
  });
  assert.equal(await read(13), 'open');
  assert.deepEqual(await forge.runDirectAction(binding, { kind: 'merge', number: 12, method: MergeMethod.squash }), {
    ok: true,
    value: '✓ Squashed and merged pull request octo/tools#12 (Change 12)',
  });
  assert.equal(await read(12), 'merged');
});

test('a direct action gh refuses fails as transient with the gh text unchanged', async () => {
  const refusing: GhState = {
    ...listed,
    mergeMethods: { rebase: false },
    issues: [ghIssue(3)],
    pullRequests: [
      ghPullRequest(12, { mergeStateStatus: 'DIRTY' }),
      ghPullRequest(13, { state: 'MERGED' }),
      ghPullRequest(14),
    ],
  };
  const failure = async (state: GhState, action: DirectAction) => {
    const result = await createMemoryGithubForge(state).forge.runDirectAction(binding, action);
    assert.ok(!result.ok);
    return result.error;
  };
  assert.deepEqual(await failure(refusing, { kind: 'merge', number: 12, method: MergeMethod.merge }), {
    kind: 'transient',
    detail: 'X Pull request octo/tools#12 is not mergeable: the merge commit cannot be cleanly created.',
  });
  assert.deepEqual(await failure(refusing, { kind: 'reopenPullRequest', number: 13 }), {
    kind: 'transient',
    detail: "X Pull request octo/tools#13 (Change 13) can't be reopened because it was already merged",
  });
  assert.deepEqual(await failure(refusing, { kind: 'merge', number: 14, method: MergeMethod.rebase }), {
    kind: 'transient',
    detail: 'GraphQL: Rebase merges are not allowed on this repository. (mergePullRequest)',
  });
  assert.deepEqual(await failure(refusing, { kind: 'closeIssue', number: 99, reason: CloseReason.completed }), {
    kind: 'transient',
    detail:
      'GraphQL: Could not resolve to an issue or pull request with the number of 99. (repository.issueOrPullRequest)',
  });
  assert.deepEqual(
    await failure(
      { ...refusing, permission: 'READ' },
      { kind: 'closeIssue', number: 3, reason: CloseReason.completed },
    ),
    {
      kind: 'transient',
      detail: 'GraphQL: octo does not have the correct permissions to execute `CloseIssue` (closeIssue)',
    },
  );
});

for (const [permission, canWrite] of [
  ['ADMIN', true],
  ['MAINTAIN', true],
  ['WRITE', true],
  ['TRIAGE', false],
  ['READ', false],
] as const)
  test(`an issue and a pull request read with ${permission} permission say whether the account may write`, async () => {
    const { forge } = createMemoryGithubForge({
      ...listed,
      permission,
      issues: [ghIssue(3)],
      pullRequests: [ghPullRequest(12)],
    });
    const [issueResult, pullResult] = [
      await forge.fetchIssueDetail(binding, 3),
      await forge.fetchPullRequestDetail(binding, 12),
    ];
    assert.ok(issueResult.ok && pullResult.ok);
    assert.deepEqual([issueResult.value.canWrite, pullResult.value.canWrite], [canWrite, canWrite]);
  });

test('issues read by number have the shape of their rows on a list page', async () => {
  const { forge } = createMemoryGithubForge({
    ...listed,
    issues: [
      ghIssue(2),
      ghIssue(3, { state: 'CLOSED', stateReason: 'COMPLETED', labels: [{ name: 'ui', color: '7057ff' }] }),
    ],
  });
  const page = await forge.fetchIssuePage(binding, firstPageQuery({ state: ListState.closed }));
  const byNumber = await forge.fetchIssuesByNumber(binding, [3]);
  assert.ok(page.ok && byNumber.ok);
  assert.deepEqual(byNumber.value, page.value.items);
  assert.deepEqual(byNumber.value[0], {
    number: 3,
    title: 'Issue 3',
    state: 'closed',
    closedAs: 'completed',
    createdAt: '2026-01-03T00:00:00Z',
    labels: [{ name: 'ui', color: '7057ff' }],
    openPrerequisites: [],
    unlistedOpenPrerequisites: 0,
    url: 'https://github.com/octo/tools/issues/3',
    parent: null,
    subIssues: { closed: 0, total: 0, issues: [], unlisted: 0 },
  });
});

test('pull requests read by number have the shape of their rows on a list page', async () => {
  const merged = ghPullRequest(12, { state: 'MERGED', checks: 'SUCCESS', labels: [{ name: 'ui', color: '7057ff' }] });
  const { forge } = createMemoryGithubForge({ ...listed, pullRequests: [merged, ghPullRequest(13)] });
  const page = await forge.fetchPullRequestPage(binding, firstPageQuery({ state: ListState.closed }));
  const byNumber = await forge.fetchPullRequestsByNumber(binding, [12]);
  assert.ok(page.ok && byNumber.ok);
  assert.deepEqual(byNumber.value, page.value.items);
  assert.deepEqual(byNumber.value, [
    {
      number: 12,
      title: 'Change 12',
      state: 'merged',
      createdAt: '2026-01-12T00:00:00Z',
      author: 'octo',
      checks: 'passed',
      labels: [{ name: 'ui', color: '7057ff' }],
    },
  ]);
});
