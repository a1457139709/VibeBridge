import test from 'node:test';
import assert from 'node:assert/strict';
import type { Workbench } from '../app/main/workbench';
import { execFileSync } from 'node:child_process';
import { encodeMessage, toNestedMessage } from '#shared/messages';
import { toForgeErrorMessage, type RepositoryReference } from '#packages/forge/domain';
import type { ForgeSidebarEvent, ShownRepositoryChoices } from '#packages/forge-sidebar/protocol';
import { requireValue } from '../app/renderer/common/required';
import { createFakeForges, forgeErrors, type FakeForge } from './support/fake-forge';
import { testDirectory } from './support/directory';
import { openNoFilter } from './support/bound-workbench';
import { openFakeTerminalWorkbench } from './support/fake-terminal';
import { panelCounts } from './support/panel-counts';

const github = (path: string, id: string): RepositoryReference => ({ forgeId: 'github', host: 'github.com', id, path });
const tools = github('octo/tools', '7001');
const forge = github('acme/forge', '7002');
type ForgeListsEvent = Extract<ForgeSidebarEvent, { kind: 'forgeLists' }>;
const renamed: FakeForge['repositories'] = [
  { id: '7001', path: 'octo/tools-x' },
  { id: '7002', path: 'acme/forge' },
];

async function projectRepositories(context: test.TestContext, bound: RepositoryReference | null) {
  const { forge: fake, forges } = createFakeForges({
    repositories: [
      { id: '7001', path: 'octo/tools' },
      { id: '7002', path: 'acme/forge' },
    ],
    origins: { 'https://github.com/octo/tools.git': 'octo/tools', 'git@github.com:acme/forge.git': 'acme/forge' },
  });
  const opened = await openFakeTerminalWorkbench(context, 'project-repositories', { forges });
  const { workbench, directory } = opened;
  const { project } = await workbench.createProject({
    name: 'Repositories',
    directory,
    panelCount: 1,
    panelCountsByType: panelCounts({ claude: 1 }),
  });
  const projectId = project.id;
  if (bound) await workbench.bindRepository(projectId, bound);
  const shownLists: ForgeListsEvent[] = [];
  const shownChoices: ShownRepositoryChoices[] = [];
  let changes = 0;
  workbench.subscribe(event => {
    if (event.kind === 'snapshot') changes++;
    if (event.kind === 'forgeLists') shownLists.push(event);
    if (event.kind === 'repositoryChoices') shownChoices.push(event.choices);
  });
  const { forgeSidebar } = workbench;
  const findProject = () => workbench.buildSnapshot().projects.find(item => item.id === projectId);
  const showRowsFromCache = async () => {
    const from = shownLists.length;
    await forgeSidebar.showList(projectId, { tab: 'issues', filter: openNoFilter });
    const first = shownLists.slice(from).find(event => event.projectId === projectId);
    return first?.lists.issues.loadedList;
  };
  const filterShownFromCache = async () => (await showRowsFromCache())?.filter;
  const recordRowsShownOnPublish = () => {
    const rowPromises: ReturnType<typeof showRowsFromCache>[] = [];
    workbench.subscribe(event => {
      if (event.kind === 'snapshot') rowPromises.push(showRowsFromCache());
    });
    return rowPromises;
  };
  return {
    forge: fake,
    view: fake.description,
    workbench,
    projectId,
    directory,
    repositoryView: () => {
      const { repository, forge: presentation, capabilities } = requireValue(findProject(), 'the project');
      return { repository, forge: presentation, capabilities };
    },
    changes: () => changes,
    shownLists,
    shownChoices,
    filterShownFromCache,
    recordRowsShownOnPublish,
    storedRepository: async () => (await opened.reopen()).buildSnapshot().projects[0].repository,
  };
}

test('binding a repository the fresh list shows stores it at its listed path, drops the cached rows, and publishes the change', async context => {
  const f = await projectRepositories(context, forge);
  await f.filterShownFromCache();
  await f.workbench.bindRepository(f.projectId, { ...tools, path: 'someone/else' });
  assert.deepEqual(f.repositoryView(), { repository: tools, ...f.view });
  assert.equal(f.changes(), 1);
  assert.equal(await f.filterShownFromCache(), undefined, 'no rows of the repository bound before show');
  assert.deepEqual(await f.storedRepository(), tools);
});

test('the change to another repository is published only after the cached rows of the old one are dropped', async context => {
  const f = await projectRepositories(context, tools);
  await f.filterShownFromCache();
  const rowPromises = f.recordRowsShownOnPublish();
  await f.workbench.bindRepository(f.projectId, forge);
  assert.deepEqual(await Promise.all(rowPromises), [null], 'one publish, showing a list with no rows yet');
});

const programBug = new TypeError('a program bug');
type Repositories = Awaited<ReturnType<typeof projectRepositories>>;
const bindFailures: [string, (f: Repositories) => void, Error][] = [
  ...forgeErrors.map((error): [string, (f: Repositories) => void, Error] => [
    `the list fails as ${error.kind}`,
    (f: Repositories) => f.forge.fail(error, 'fetchListedRepository'),
    new Error(
      encodeMessage('bindListFailed', {
        reason: toNestedMessage(toForgeErrorMessage(error, 'fake-forge')),
      }),
    ),
  ]),
  [
    'the list does not show the repository',
    f => {
      f.forge.repositories = [{ id: '7001', path: 'octo/tools' }];
    },
    new Error(encodeMessage('repositoryNotListed')),
  ],
  [
    'reading the list hits an error the forge does not name',
    f => f.forge.throwFrom(programBug, 'fetchListedRepository'),
    programBug,
  ],
];
for (const [check, breakForge, failure] of bindFailures) {
  test(`binding throws and leaves the binding as it was when ${check}`, async context => {
    const f = await projectRepositories(context, tools);
    breakForge(f);
    await assert.rejects(f.workbench.bindRepository(f.projectId, forge), failure);
    assert.deepEqual(f.repositoryView(), { repository: tools, ...f.view });
    assert.equal(f.changes(), 0);
    assert.deepEqual(await f.storedRepository(), tools);
  });
}

const originAt = async (context: test.TestContext, scope: string, url: string) => {
  const directory = await testDirectory(context, scope);
  execFileSync('git', ['init', '-q', directory]);
  execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', url]);
  return directory;
};

async function openUnboundWithToolsOrigin(context: test.TestContext) {
  const f = await projectRepositories(context, null);
  execFileSync('git', ['init', '-q', f.directory]);
  execFileSync('git', ['-C', f.directory, 'remote', 'add', 'origin', 'https://github.com/octo/tools.git']);
  return f;
}

test("the sidebar's repositories to bind offer the repository origin points at in the project directory", async context => {
  const f = await openUnboundWithToolsOrigin(context);
  await f.workbench.forgeSidebar.showRepositoryChoices(f.projectId);
  const choices = f.shownChoices.at(-1);
  assert.ok(choices?.ok);
  assert.deepEqual(choices.value.origin, tools);
});

test('the repositories to bind offer the repository origin points at in the directory given', async context => {
  const f = await openUnboundWithToolsOrigin(context);
  const given = await originAt(context, 'project-repositories-shown', 'git@github.com:acme/forge.git');
  const choices = await f.workbench.fetchRepositoryChoices(f.projectId, given);
  assert.ok(choices.ok);
  assert.deepEqual(choices.value.origin, forge);
});

test('unbinding stores it, shows the default forge, drops the cached rows, and asks the forge nothing', async context => {
  const f = await projectRepositories(context, tools);
  await f.filterShownFromCache();
  const asked = f.forge.requests.length;
  await f.workbench.unbindRepository(f.projectId);
  assert.equal(f.forge.requests.length, asked);
  assert.deepEqual(f.repositoryView(), { repository: null, ...f.view });
  assert.equal(f.changes(), 1);
  assert.equal(await f.filterShownFromCache(), undefined);
  assert.equal(await f.storedRepository(), null);
});

test('a manual refresh that locates the renamed repository stores the current path, publishes it once, and keeps the cached rows', async context => {
  const f = await projectRepositories(context, tools);
  await f.filterShownFromCache();
  f.forge.repositories = renamed;
  const asked = f.forge.requests.length;
  await f.workbench.refreshForgeList(f.projectId);
  assert.equal(f.forge.requests.length, asked + 1, 'correcting the path adds no request to the list read');
  assert.deepEqual(f.repositoryView().repository, github('octo/tools-x', '7001'));
  assert.equal(f.changes(), 1);
  assert.deepEqual(await f.filterShownFromCache(), openNoFilter, 'the rows stay cached');
  assert.deepEqual(await f.storedRepository(), github('octo/tools-x', '7001'));
});

for (const [binding, stored] of [
  ['the repository is still at its bound path', tools],
  ['the project is unbound', null],
] as const) {
  test(`a manual refresh leaves the binding as it was and publishes no change when ${binding}`, async context => {
    const f = await projectRepositories(context, stored);
    await f.filterShownFromCache();
    await f.workbench.refreshForgeList(f.projectId);
    assert.equal(f.changes(), 0);
    assert.deepEqual(await f.storedRepository(), stored);
  });
}

for (const { change, changeBinding, expected } of [
  {
    change: 'unbinding',
    changeBinding: (workbench: Workbench, projectId: string) => workbench.unbindRepository(projectId),
    expected: null,
  },
  {
    change: 'rebinding',
    changeBinding: (workbench: Workbench, projectId: string) => workbench.bindRepository(projectId, forge),
    expected: forge,
  },
]) {
  test(`${change} the project while a manual refresh reads leaves the binding as the user set it`, async context => {
    const f = await projectRepositories(context, tools);
    await f.filterShownFromCache();
    f.forge.repositories = renamed;
    const asked = f.forge.requests.length;
    const release = f.forge.holdNextAnswers(1);
    const refreshed = f.workbench.refreshForgeList(f.projectId);
    await f.forge.untilAsked(asked + 1);
    await changeBinding(f.workbench, f.projectId);
    release();
    await refreshed;
    assert.deepEqual(f.repositoryView().repository, expected);
  });
}

test('an unbound project has no repository to dispatch from and no direct actions', async context => {
  const f = await projectRepositories(context, null);
  await assert.rejects(
    f.workbench.dispatchIssue(f.projectId, {
      issue: { number: 3, title: 'Issue 3' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel: { kind: 'new', panelType: 'claude' },
      invertMethod: false,
    }),
    /noRepositoryBound/,
  );
  await assert.rejects(
    f.workbench.performDirectAction(f.projectId, { kind: 'reopenIssue', number: 3 }),
    /noRepositoryBound/,
  );
});

for (const [change, endBinding] of [
  ['unbinding', (workbench: Workbench, projectId: string) => workbench.unbindRepository(projectId)],
  ['deleting', (workbench: Workbench, projectId: string) => workbench.deleteProject(projectId)],
] as const) {
  test(`${change} the project drops its lists, so rows that arrive afterwards are not shown`, async context => {
    const f = await projectRepositories(context, tools);
    await f.filterShownFromCache();
    const asked = f.forge.requests.length;
    const release = f.forge.holdNextAnswers(1);
    const refetched = f.workbench.forgeSidebar.refetchListAndOpenDetail(f.projectId);
    await f.forge.untilAsked(asked + 1);
    await endBinding(f.workbench, f.projectId);
    const shownBefore = f.shownLists.length;
    release();
    await refetched;
    assert.equal(f.shownLists.length, shownBefore);
  });
}

test('binding a project deleted while the forge confirms the repository throws', async context => {
  const f = await projectRepositories(context, null);
  const asked = f.forge.requests.length;
  const release = f.forge.holdNextAnswers(1);
  const rejected = assert.rejects(f.workbench.bindRepository(f.projectId, tools), /projectMissing/);
  await f.forge.untilAsked(asked + 1);
  await f.workbench.deleteProject(f.projectId);
  release();
  await rejected;
  assert.deepEqual(f.workbench.buildSnapshot().projects, []);
});
