import test from 'node:test';
import assert from 'node:assert/strict';
import type { RepositoryReference } from '../app/shared/forge/forge';
import { Workbench } from '../app/main/workbench';
import { ghDouble } from './support/gh-double';
import {
  bindListed,
  day,
  issueDetail,
  openNoFilter,
  pullRequestDetail,
  refreshList,
  showList,
  shownLists,
} from './support/bound-workbench';
import type { ForgeLists } from '../app/shared/forge/sidebar-data';
import { interactiveWorkbench } from './support/interactive-workbench';

const github = (path: string, id: string): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });
let lastRepositoryId = 7000;

async function boundToTools(context: test.TestContext, scope: string) {
  const toolsId = ++lastRepositoryId;
  const account = { account: 'octo', repositories: [{ id: toolsId, path: 'octo/tools' }, 'acme/forge'] };
  const double = await ghDouble(context, account);
  const f = await interactiveWorkbench(scope);
  const { project } = await f.create('Located');
  await bindListed(f.workbench, project.id, 'octo/tools');
  const bound = () => f.workbench.snapshot().projects[0].repository;
  return { double, f, projectId: project.id, account, id: String(toolsId), bound };
}

const asked = (calls: string[][]) =>
  calls.map(args => {
    if (args[1] === 'graphql') {
      const field = (key: string) => {
        const arg = args.find(arg => arg.startsWith(`${key}=`));
        assert.ok(arg, `the query names its ${key}`);
        return arg.slice(key.length + 1);
      };
      return `graphql ${field('owner')}/${field('name')}`;
    }
    if (args[0] === 'api') return `api ${args[1]}`;
    return `${args[0]} ${args[1]} --repo ${args[args.indexOf('--repo') + 1]}`;
  });
const toolsItems = {
  issues: [{ number: 3, title: 'Issue 3', state: 'OPEN' as const, createdAt: day(3), labels: [] }],
  pullRequests: [{ number: 4, title: 'Change 4', state: 'OPEN' as const }],
};
const closeIssue3 = { kind: 'closeIssue', number: 3, reason: 'completed' } as const;

test('a read of a repository still at its bound path asks gh once, checking the repository in the same request', async context => {
  const { double, f, projectId, account } = await boundToTools(context, 'repository-checked');
  try {
    await double.set({ ...account, ...toolsItems });
    await double.calls();
    assert.ok((await showList(f.workbench, projectId)).issues.loaded);
    assert.deepEqual(asked(await double.calls()), ['graphql octo/tools'], 'a list page');
    assert.ok((await issueDetail(f.workbench, projectId, 3)).ok);
    assert.deepEqual(asked(await double.calls()), ['graphql octo/tools'], 'an issue');
    assert.ok((await pullRequestDetail(f.workbench, projectId, 4)).ok);
    assert.deepEqual(asked(await double.calls()), ['graphql octo/tools'], 'a pull request');
  } finally {
    await f.close();
  }
});

test('a direct action with no current path in memory locates the repository by its ID, then writes at that path', async context => {
  const { double, f, projectId, id, account } = await boundToTools(context, 'repository-written-located');
  try {
    await double.set({ ...account, ...toolsItems, repositories: [{ id: Number(id), path: 'octo/tools-x' }] });
    await double.calls();
    assert.ok((await f.workbench.performDirectAction(projectId, closeIssue3)).ok);
    assert.deepEqual(asked(await double.calls()), [`api repositories/${id}`, 'issue close --repo octo/tools-x']);
  } finally {
    await f.close();
  }
});

test('a direct action after an accepted read writes at that path with one gh call and no locating', async context => {
  const { double, f, projectId, account } = await boundToTools(context, 'repository-written-read');
  try {
    await double.set({ ...account, ...toolsItems });
    await showList(f.workbench, projectId);
    await double.calls();
    assert.ok((await f.workbench.performDirectAction(projectId, closeIssue3)).ok);
    assert.deepEqual(asked(await double.calls()), ['issue close --repo octo/tools']);
  } finally {
    await f.close();
  }
});

test('a direct action after a read located the renamed repository writes at its current path with one gh call', async context => {
  const { double, f, projectId, id, account } = await boundToTools(context, 'repository-written');
  try {
    await double.set({ ...account, ...toolsItems, repositories: [{ id: Number(id), path: 'octo/tools-x' }] });
    await showList(f.workbench, projectId);
    await double.calls();
    assert.ok((await f.workbench.performDirectAction(projectId, closeIssue3)).ok);
    assert.deepEqual(asked(await double.calls()), ['issue close --repo octo/tools-x']);
  } finally {
    await f.close();
  }
});

for (const [move, redirects, calls] of [
  [
    'renamed while GitHub redirects its former path',
    { 'octo/tools': 'octo/tools-x' },
    ['graphql octo/tools', 'api repositories/{id}', 'graphql octo/tools-x'],
  ],
  ['renamed with no redirect left', {}, ['graphql octo/tools', 'api repositories/{id}', 'graphql octo/tools-x']],
] as const) {
  test(`a bound repository ${move} is located by its ID, its list is searched at the new path, and the binding stays as it was`, async context => {
    const { double, f, projectId, id, bound, account } = await boundToTools(context, 'repository-renamed');
    try {
      await double.set({
        ...account,
        ...toolsItems,
        repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'],
        redirects,
      });
      await double.calls();
      const { issues } = await showList(f.workbench, projectId);
      assert.deepEqual(issues.loaded?.counts, { open: 1, closed: 0 }, 'the list is searched at the new path');
      assert.deepEqual(
        asked(await double.calls()),
        calls.map(call => call.replace('{id}', id)),
      );
      assert.deepEqual(bound(), github('octo/tools', id));
    } finally {
      await f.close();
    }
  });
}

test('once a renamed repository is located, later reads in the same session ask gh once at its current path', async context => {
  const { double, f, projectId, id, account } = await boundToTools(context, 'repository-remembered');
  try {
    await double.set({ ...account, ...toolsItems, repositories: [{ id: Number(id), path: 'octo/tools-x' }] });
    await showList(f.workbench, projectId);
    await double.calls();
    assert.ok((await issueDetail(f.workbench, projectId, 3)).ok);
    assert.deepEqual(asked(await double.calls()), ['graphql octo/tools-x'], 'an issue');
    assert.ok((await showList(f.workbench, projectId, { tab: 'pullRequests' })).pullRequests.loaded);
    assert.deepEqual(asked(await double.calls()), ['graphql octo/tools-x'], 'a list page');
  } finally {
    await f.close();
  }
});

test('a bound repository moved away from a path another repository took is read by its ID at its new path', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'repository-displaced');
  try {
    await double.set({
      ...account,
      ...toolsItems,
      repositories: [
        { id: Number(id) + 1, path: 'octo/tools' },
        { id: Number(id), path: 'octo/tools-moved' },
      ],
    });
    await double.calls();
    const detail = await issueDetail(f.workbench, projectId, 3);
    assert.ok(detail.ok);
    assert.equal(detail.issue.url, 'https://github.com/octo/tools-moved/issues/3', 'the detail read at the new path');
    assert.deepEqual(asked(await double.calls()), [
      'graphql octo/tools',
      `api repositories/${id}`,
      'graphql octo/tools-moved',
    ]);
    assert.deepEqual(bound(), github('octo/tools', id));
  } finally {
    await f.close();
  }
});

test('a deleted bound repository is inaccessible to reads and writes alike, and the binding stays as it was', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'repository-deleted');
  try {
    await double.set({ ...account, ...toolsItems, repositories: ['acme/forge'] });
    const { failed } = (await showList(f.workbench, projectId)).issues;
    assert.equal(failed?.failure.kind, 'inaccessible');
    assert.equal(failed?.account, 'octo');
    const detail = await issueDetail(f.workbench, projectId, 3);
    assert.equal(!detail.ok && detail.failure.kind, 'inaccessible');
    await double.calls();
    const written = await f.workbench.performDirectAction(projectId, { kind: 'reopenIssue', number: 3 });
    assert.equal(!written.ok && written.failure.kind, 'inaccessible');
    assert.deepEqual(asked(await double.calls()), [`api repositories/${id}`], 'nothing is written');
    assert.deepEqual(bound(), github('octo/tools', id));
  } finally {
    await f.close();
  }
});

test("a new repository at a deleted bound repository's path is not the bound one: the binding is inaccessible and stays as it was", async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'repository-replaced');
  try {
    await double.set({ ...account, repositories: [{ id: Number(id) + 1, path: 'octo/tools' }] });
    const { failed } = (await showList(f.workbench, projectId)).issues;
    assert.equal(failed?.failure.kind, 'inaccessible');
    assert.equal(failed?.account, 'octo');
    assert.deepEqual(bound(), github('octo/tools', id));
  } finally {
    await f.close();
  }
});

async function filterShownFromCache(workbench: Workbench, projectId: string) {
  let first: ForgeLists | undefined;
  const stop = workbench.subscribe(event => {
    if (event.kind === 'forgeLists' && event.projectId === projectId) first ??= event.lists;
  });
  try {
    await workbench.forgeSidebar.showList(projectId, { tab: 'issues', filter: openNoFilter });
  } finally {
    stop();
  }
  return first?.issues.loaded?.filter;
}

test("correcting the binding path after a manual refresh keeps the project's cached rows; rebinding or unbinding drops them at once", async context => {
  const { double, f, projectId, id, account } = await boundToTools(context, 'cached-rows-binding');
  try {
    await showList(f.workbench, projectId);
    await double.set({ ...account, repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'] });
    await refreshList(f.workbench, projectId);
    assert.deepEqual(
      await filterShownFromCache(f.workbench, projectId),
      openNoFilter,
      'the rows stay cached once the binding path is corrected',
    );
    await bindListed(f.workbench, projectId, 'acme/forge');
    assert.equal(
      await filterShownFromCache(f.workbench, projectId),
      undefined,
      'no rows of the repository bound before show',
    );
    await f.workbench.unbindRepository(projectId);
    assert.equal(await filterShownFromCache(f.workbench, projectId), undefined, 'no rows show once unbound');
  } finally {
    await f.close();
  }
});

test('a manual refresh after a rename writes the current path to the binding, asking gh nothing beyond its reads, and the app reopens at that path', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'binding-corrected');
  let reopened: Workbench | undefined;
  try {
    await showList(f.workbench, projectId);
    await double.set({ ...account, repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'] });
    await double.calls();
    await refreshList(f.workbench, projectId);
    assert.deepEqual(asked(await double.calls()), [
      'graphql octo/tools',
      `api repositories/${id}`,
      'graphql octo/tools-x',
    ]);
    assert.deepEqual(bound(), github('octo/tools-x', id));
    const [last] = f.events.filter(event => event.kind === 'snapshot').slice(-1);
    assert.deepEqual(last?.kind === 'snapshot' && last.snapshot.projects[0].repository, github('octo/tools-x', id));
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(reopened.snapshot().projects[0].repository, github('octo/tools-x', id));
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a background update after a rename reads at the current path and leaves the binding as it was', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'binding-kept-in-background');
  try {
    await f.workbench.forgeSidebar.reportPresence({ visible: true, foreground: false, projectId });
    await showList(f.workbench, projectId);
    await double.set({ ...account, repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'] });
    await double.calls();
    const { issues } = await shownLists(f.workbench, projectId, () =>
      f.workbench.forgeSidebar.reportPresence({ visible: true, foreground: true, projectId }),
    );
    assert.equal(issues.failed, null);
    assert.ok(asked(await double.calls()).includes('graphql octo/tools-x'), 'the update read at the current path');
    assert.deepEqual(bound(), github('octo/tools', id));
  } finally {
    await f.close();
  }
});

for (const { change, askedUntilReleased, changeBinding, expected } of [
  {
    change: 'unbinding',
    askedUntilReleased: 2,
    changeBinding: (workbench: Workbench, projectId: string) => workbench.unbindRepository(projectId),
    expected: () => null,
  },
  {
    change: 'rebinding',
    askedUntilReleased: 3,
    changeBinding: (workbench: Workbench, projectId: string, other: RepositoryReference) =>
      workbench.bindRepository(projectId, other),
    expected: (other: RepositoryReference) => other,
  },
]) {
  test(`${change} the project while a manual refresh reads leaves the binding as the user set it`, async context => {
    const { double, f, projectId, id, bound, account } = await boundToTools(context, `binding-${change}`);
    try {
      const { directory } = f.workbench.snapshot().projects[0];
      const choices = await f.workbench.fetchRepositoryChoices(projectId, directory);
      const other = choices.ok && choices.repositories.find(item => item.path === 'acme/forge');
      assert.ok(other);
      await showList(f.workbench, projectId);
      const renamed = { ...account, repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'] };
      await double.set({ ...renamed, answerOnceAsked: askedUntilReleased });
      await double.calls();
      const refreshed = f.workbench.refreshForgeList(projectId).then(() => f.workbench.correctBindingPath(projectId));
      await double.untilAsked(1);
      await double.set(renamed);
      await changeBinding(f.workbench, projectId, other);
      await f.workbench.fetchRepositoryChoices(projectId, directory);
      await refreshed;
      assert.deepEqual(bound(), expected(other));
    } finally {
      await f.close();
    }
  });
}
