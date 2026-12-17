import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import type { ListQuery, RepositoryReference } from '../app/shared/forge/forge';
import type { Forge } from '../app/main/forge/forge';
import { createForges } from '../app/main/forge/forges';
import { ghDouble } from './support/gh-double';

const github = (path: string, id: string): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });
const listQuery: ListQuery = { filter: { search: '', state: 'open', labels: [] }, cursor: null };
const listed = {
  account: 'octo',
  repositories: [
    { id: 7001, path: 'octo/tools' },
    { id: 7002, path: 'Octo/VibeBridge' },
  ],
};

test('the repositories to bind carry the account, every listed repository, and the one origin points at in its listed spelling', async context => {
  await ghDouble(context, listed);
  const { github: forge } = createForges();
  assert.deepEqual(await forge.fetchRepositoryChoices('github.com', 'git@github.com:octo/vibebridge.git'), {
    ok: true,
    value: {
      account: 'octo',
      repositories: [github('octo/tools', '7001'), github('Octo/VibeBridge', '7002')],
      origin: github('Octo/VibeBridge', '7002'),
    },
  });
});

for (const [where, originUrl] of [
  ['there is no origin', null],
  ['origin points at another host', 'git@gitlab.com:octo/tools.git'],
  ['origin points at a repository the list does not show', 'https://github.com/acme/forge.git'],
] as const) {
  test(`the repositories to bind offer no origin when ${where}`, async context => {
    await ghDouble(context, listed);
    const choices = await createForges().github.fetchRepositoryChoices('github.com', originUrl);
    assert.ok(choices.ok);
    assert.equal(choices.value.origin, null);
  });
}

test('a listed repository is found by its ID at its listed path, and an unlisted one is null', async context => {
  await ghDouble(context, listed);
  const { github: forge } = createForges();
  assert.deepEqual(await forge.fetchListedRepository(github('someone/else', '7001')), {
    ok: true,
    value: github('octo/tools', '7001'),
  });
  assert.deepEqual(await forge.fetchListedRepository(github('octo/tools', '9999')), { ok: true, value: null });
});

test("a repository's current path in memory is known once a read located it, asking gh nothing more", async context => {
  const moved = github('octo/moved', '8001');
  const double = await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  const { github: forge } = createForges();
  assert.deepEqual(forge.chooseCurrentRepository(moved), moved, 'the bound path stands before a read');
  await forge.fetchIssuePage(moved, listQuery);
  await double.calls();
  assert.deepEqual(forge.chooseCurrentRepository(moved), { ...moved, path: 'octo/moved-x' });
  assert.deepEqual(await double.calls(), []);
});

test('a current path one Forges table located is unknown to another, which reads at the bound path', async context => {
  const moved = github('octo/moved', '8001');
  await ghDouble(context, { account: 'octo', repositories: [{ id: 8001, path: 'octo/moved-x' }] });
  await createForges().github.fetchIssuePage(moved, listQuery);
  assert.deepEqual(createForges().github.chooseCurrentRepository(moved), moved);
});

test("a forge's description names it and declares its capabilities", () => {
  assert.deepEqual(createForges().github.description, {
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

const gone = github('octo/gone', '9001');
const notResolved = "GraphQL: Could not resolve to a Repository with the name 'octo/gone'. (repository)";
const notFoundById = 'gh: Not Found (HTTP 404)\nHTTP 404: Not Found (https://api.github.com/repositories/9001)';
const calls: [string, (forge: Forge) => Promise<unknown>, string][] = [
  ['an issue page', forge => forge.fetchIssuePage(gone, listQuery), notResolved],
  ['a pull request page', forge => forge.fetchPullRequestPage(gone, listQuery), notResolved],
  ['issues by number', forge => forge.fetchIssuesByNumber(gone, [3]), notResolved],
  ['pull requests by number', forge => forge.fetchPullRequestsByNumber(gone, [4]), notResolved],
  ['an issue', forge => forge.fetchIssueDetail(gone, 3), notResolved],
  ['a pull request', forge => forge.fetchPullRequestDetail(gone, 4), notResolved],
  ['a direct action', forge => forge.runDirectAction(gone, { kind: 'reopenIssue', number: 3 }), notFoundById],
];
for (const [call, ask, detail] of calls) {
  test(`${call} of an inaccessible repository carries the signed-in account`, async context => {
    await ghDouble(context, listed);
    assert.deepEqual(await ask(createForges().github), {
      ok: false,
      error: { kind: 'inaccessible', detail, account: 'octo' },
    });
  });
}

test('an inaccessible repository whose account gh cannot name carries no account', async context => {
  await ghDouble(context, { ...listed, failure: { code: 1, stderr: 'HTTP 404: Not Found\n' } });
  assert.deepEqual(await createForges().github.fetchIssuePage(gone, listQuery), {
    ok: false,
    error: { kind: 'inaccessible', detail: 'HTTP 404: Not Found', account: null },
  });
});

test('a forge CLI that is not installed fails with no detail', async context => {
  const double = await ghDouble(context, listed);
  double.uninstall();
  assert.deepEqual(await createForges().github.fetchIssuePage(gone, listQuery), {
    ok: false,
    error: { kind: 'notInstalled' },
  });
});

const programBug = new TypeError('a program bug');
const breakGh = (context: TestContext, asked: (args: readonly string[]) => boolean) => {
  const run = childProcess.execFile;
  context.mock.method(childProcess, 'execFile', (...call: Parameters<typeof run>) => {
    if (asked(call[1] ?? [])) throw programBug;
    return run(...call);
  });
};

test('an error gh does not name rejects the read instead of passing as a failure', async context => {
  await ghDouble(context, listed);
  breakGh(context, () => true);
  await assert.rejects(createForges().github.fetchIssuePage(gone, listQuery), programBug);
});

test('an error gh does not name while looking up the account rejects the read', async context => {
  await ghDouble(context, listed);
  breakGh(context, args => args.includes('user'));
  await assert.rejects(createForges().github.fetchIssueDetail(gone, 3), programBug);
});
