import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectRepositories } from '../app/main/projects/project-repositories';
import childProcess, { execFileSync } from 'node:child_process';
import { createForges } from '../app/main/forge/forges';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';
import { SerialQueue } from '../app/main/serial-queue';
import type { RepositoryReference } from '../app/shared/forge/forge';
import type { ForgeSidebarEvent } from '../app/shared/forge/sidebar-data';
import { ghDouble } from './support/gh-double';
import { type GhState } from './fixtures/fake-github.cjs';
import { testDirectory } from './support/directory';
import { openNoFilter } from './support/bound-workbench';

const projectId = 'project';
const github = (path: string, id: string): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });
const tools = github('octo/tools', '7001');
const forge = github('acme/forge', '7002');
const account: GhState = {
  account: 'octo',
  repositories: [
    { id: 7001, path: 'octo/tools' },
    { id: 7002, path: 'acme/forge' },
  ],
};
const renamed: GhState = {
  ...account,
  repositories: [
    { id: 7001, path: 'octo/tools-x' },
    { id: 7002, path: 'acme/forge' },
  ],
};
const githubView = {
  forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
  capabilities: createForges().github.description.capabilities,
};

async function projectRepositories(
  context: test.TestContext,
  stored: Record<string, RepositoryReference>,
  state: GhState = account,
) {
  const double = await ghDouble(context, state);
  const directory = await testDirectory(context, 'project-repositories');
  const queue = new SerialQueue();
  const written: [string, ...unknown[]][] = [];
  const events: ForgeSidebarEvent[] = [];
  let changes = 0;
  const repositories = new ProjectRepositories({
    forges: createForges(),
    stored,
    store: {
      saveRepositoryBinding: async (id, repository) => void written.push(['bind', id, repository]),
      deleteRepositoryBinding: async id => void written.push(['unbind', id]),
    },
    directory: () => directory,
    enqueueProjectOperation: (_projectId, work) => queue.enqueue(work),
    changed: () => changes++,
    emit: event => events.push(event),
  });
  const filterShownFromCache = async () => {
    const from = events.length;
    await repositories.sidebar.showList(projectId, { tab: 'issues', filter: openNoFilter });
    const first = events.slice(from).find(event => event.kind === 'forgeLists' && event.projectId === projectId);
    return first?.kind === 'forgeLists' ? first.lists.issues.loaded?.filter : undefined;
  };
  return {
    double,
    directory,
    repositories,
    written,
    changes: () => changes,
    filterShownFromCache,
  };
}

test('binding a repository the fresh list shows stores it at its listed path, drops the cached rows, and publishes the change', async context => {
  const f = await projectRepositories(context, { [projectId]: forge });
  await f.filterShownFromCache();
  await f.repositories.bind(projectId, { ...tools, path: 'someone/else' });
  assert.deepEqual(f.written, [['bind', projectId, tools]]);
  assert.deepEqual(f.repositories.buildRepositoryView(projectId), { repository: tools, ...githubView });
  assert.equal(f.changes(), 1);
  assert.equal(await f.filterShownFromCache(), undefined, 'no rows of the repository bound before show');
});

const programBug = new TypeError('a program bug');
for (const [check, state, breakGh, failure] of [
  [
    'the list cannot be read',
    { ...account, failure: { code: 1, stderr: 'HTTP 502: Bad Gateway\n' } },
    () => undefined,
    new Error(encodeMessage('bindListFailed', { reason: toNestedMessage('HTTP 502: Bad Gateway') })),
  ],
  [
    'the forge CLI is not installed',
    account,
    (f: Awaited<ReturnType<typeof projectRepositories>>) => f.double.uninstall(),
    new Error(
      encodeMessage('bindListFailed', { reason: toNestedMessage(encodeMessage('forgeNotInstalled', { cli: 'gh' })) }),
    ),
  ],
  [
    'the list does not show the repository',
    { ...account, repositories: ['octo/tools'] },
    () => undefined,
    new Error(encodeMessage('repositoryNotListed')),
  ],
  [
    'reading the list hits an error gh does not name',
    account,
    (_f: unknown, context: test.TestContext) =>
      context.mock.method(childProcess, 'execFile', () => {
        throw programBug;
      }),
    programBug,
  ],
] satisfies [
  string,
  GhState,
  (f: Awaited<ReturnType<typeof projectRepositories>>, context: test.TestContext) => unknown,
  Error,
][]) {
  test(`binding throws and leaves the binding as it was when ${check}`, async context => {
    const f = await projectRepositories(context, { [projectId]: tools }, state);
    breakGh(f, context);
    await assert.rejects(f.repositories.bind(projectId, forge), failure);
    assert.deepEqual(f.written, []);
    assert.deepEqual(f.repositories.buildRepositoryView(projectId), { repository: tools, ...githubView });
    assert.equal(f.changes(), 0);
  });
}

const originAt = async (context: test.TestContext, scope: string, url: string) => {
  const directory = await testDirectory(context, scope);
  execFileSync('git', ['init', '-q', directory]);
  execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', url]);
  return directory;
};

for (const [where, directoryOf, offered] of [
  ['the project directory, when none is given', async () => undefined, tools],
  [
    'the directory the Workbench passes',
    (context: test.TestContext) => originAt(context, 'project-repositories-shown', 'git@github.com:acme/forge.git'),
    forge,
  ],
] as const) {
  test(`the repositories to bind offer the repository origin points at in ${where}`, async context => {
    const f = await projectRepositories(context, {});
    execFileSync('git', ['init', '-q', f.directory]);
    execFileSync('git', ['-C', f.directory, 'remote', 'add', 'origin', 'https://github.com/octo/tools.git']);
    const choices = await f.repositories.fetchRepositoryChoices(projectId, await directoryOf(context));
    assert.ok(choices.ok);
    assert.deepEqual(choices.value.origin, offered);
  });
}

test('unbinding stores it, shows the default forge, drops the cached rows, and asks gh nothing', async context => {
  const f = await projectRepositories(context, { [projectId]: tools });
  await f.filterShownFromCache();
  await f.double.calls();
  await f.repositories.unbind(projectId);
  assert.deepEqual(await f.double.calls(), []);
  assert.deepEqual(f.written, [['unbind', projectId]]);
  assert.deepEqual(f.repositories.buildRepositoryView(projectId), { repository: null, ...githubView });
  assert.equal(f.changes(), 1);
  assert.equal(await f.filterShownFromCache(), undefined);
});

test('correcting after a read located the renamed repository stores the current path, keeps the cached rows, and asks gh nothing', async context => {
  const f = await projectRepositories(context, { [projectId]: tools });
  await f.filterShownFromCache();
  await f.double.set(renamed);
  await f.repositories.sidebar.refetchListAndOpenDetail(projectId);
  await f.double.calls();
  await f.repositories.correctBindingPath(projectId);
  assert.deepEqual(await f.double.calls(), []);
  assert.deepEqual(f.written, [['bind', projectId, github('octo/tools-x', '7001')]]);
  assert.deepEqual(f.repositories.buildRepositoryView(projectId).repository, github('octo/tools-x', '7001'));
  assert.equal(f.changes(), 1);
  assert.deepEqual(await f.filterShownFromCache(), openNoFilter, 'the rows stay cached');
});

for (const [binding, stored] of [
  ['the repository is still at its bound path', { [projectId]: tools }],
  ['the project is unbound', {}],
] as const) {
  test(`correcting changes nothing when ${binding}`, async context => {
    const f = await projectRepositories(context, stored);
    await f.filterShownFromCache();
    await f.repositories.sidebar.refetchListAndOpenDetail(projectId);
    await f.double.calls();
    await f.repositories.correctBindingPath(projectId);
    assert.deepEqual(await f.double.calls(), []);
    assert.deepEqual(f.written, []);
    assert.equal(f.changes(), 0);
  });
}

for (const { change, askedUntilReleased, changeBinding, expected } of [
  {
    change: 'unbinding',
    askedUntilReleased: 2,
    changeBinding: (repositories: ProjectRepositories) => repositories.unbind(projectId),
    expected: null,
  },
  {
    change: 'rebinding',
    askedUntilReleased: 3,
    changeBinding: (repositories: ProjectRepositories) => repositories.bind(projectId, forge),
    expected: forge,
  },
]) {
  test(`${change} the project while a manual refresh reads leaves the binding as the user set it`, async context => {
    const f = await projectRepositories(context, { [projectId]: tools });
    await f.filterShownFromCache();
    await f.double.set({ ...renamed, answerOnceAsked: askedUntilReleased });
    await f.double.calls();
    const refreshed = f.repositories.sidebar
      .refetchListAndOpenDetail(projectId)
      .then(() => f.repositories.correctBindingPath(projectId));
    await f.double.untilAsked(1);
    await f.double.set(renamed);
    await changeBinding(f.repositories);
    await f.repositories.fetchRepositoryChoices(projectId, f.directory);
    await refreshed;
    assert.deepEqual(f.repositories.buildRepositoryView(projectId).repository, expected);
  });
}

test("a dispatch target carries the repository's current path and links issues at it", async context => {
  const f = await projectRepositories(context, { [projectId]: tools }, renamed);
  await f.filterShownFromCache();
  const { repository, issueUrl } = f.repositories.requireDispatchRepository(projectId);
  assert.deepEqual(repository, github('octo/tools-x', '7001'));
  assert.equal(issueUrl(3), 'https://github.com/octo/tools-x/issues/3');
});

test('an unbound project has no dispatch target and no direct actions', async context => {
  const f = await projectRepositories(context, {});
  assert.throws(() => f.repositories.requireDispatchRepository(projectId), /noRepositoryBound/);
  await assert.rejects(
    f.repositories.runDirectAction(projectId, { kind: 'reopenIssue', number: 3 }),
    /noRepositoryBound/,
  );
});

test('forgetting a project drops its binding and its cached rows without storing anything', async context => {
  const f = await projectRepositories(context, { [projectId]: tools });
  await f.filterShownFromCache();
  f.repositories.discardProjectBinding(projectId);
  assert.deepEqual(f.repositories.buildRepositoryView(projectId), { repository: null, ...githubView });
  assert.equal(await f.filterShownFromCache(), undefined);
  assert.deepEqual(f.written, []);
});
