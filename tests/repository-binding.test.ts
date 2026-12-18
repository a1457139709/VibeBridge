import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { Workbench } from '../app/main/workbench';
import {
  findOriginElsewhereThanBinding,
  type ForgeResult,
  type RepositoryChoices,
  type RepositoryReference,
} from '../app/shared/forge/forge';
import { ghDouble } from './support/gh-double';
import { bindListed, refreshList, showList, shownLists } from './support/bound-workbench';
import { interactiveWorkbench } from './support/interactive-workbench';

const account = { account: 'octo', repositories: ['octo/tools', 'Octo/VibeBridge', 'acme/forge'] };
const github = (path: string, id = '1'): RepositoryReference => ({ forge: 'github', host: 'github.com', id, path });

function setOrigin(directory: string, url: string) {
  execFileSync('git', ['init', '-q', directory]);
  execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', url]);
}

test('the repository origin points at is offered by default, and binding writes only a repository a fresh list shows', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-binding');
  try {
    setOrigin(f.directory, 'git@github.com:octo/vibebridge.git');
    const { project } = await f.create('Bound');
    const choices = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(choices.ok);
    assert.deepEqual(
      choices.value.repositories.map(item => [item.forge, item.host, item.path]),
      account.repositories.map(path => ['github', 'github.com', path]),
    );
    assert.equal(
      new Set(choices.value.repositories.map(item => item.id)).size,
      3,
      'each listed repository has its own ID',
    );
    const [tools, vibeBridge, forge] = choices.value.repositories;
    assert.deepEqual(choices.value.origin, vibeBridge);
    assert.equal(choices.value.account, 'octo');
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null, 'offering a default does not bind');

    await assert.rejects(
      f.workbench.bindRepository(project.id, github('octo/tools')),
      /repositoryNotListed/,
      'a listed path with an ID the forge does not list',
    );
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null);

    await f.workbench.bindRepository(project.id, { ...tools, path: 'someone/else' });
    assert.deepEqual(
      f.workbench.buildSnapshot().projects[0].repository,
      tools,
      'the listed ID binds at its listed path',
    );
    await f.workbench.bindRepository(project.id, vibeBridge);
    assert.deepEqual(f.workbench.buildSnapshot().projects[0].repository, vibeBridge, 'binding again rebinds');
    await f.workbench.bindRepository(project.id, forge);
    await f.workbench.quit();
    const reopened = await Workbench.open(f.directory);
    try {
      assert.deepEqual(reopened.buildSnapshot().projects[0].repository, forge);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('forge failures are classified into the four kinds and carry the forge text unchanged', async context => {
  const double = await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-failures');
  try {
    const { project } = await f.create('Failing');
    const graphqlMissing = JSON.stringify({
      errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository' }],
    });
    for (const [failure, error] of [
      [
        { code: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' },
        { kind: 'loggedOut', detail: 'To get started with GitHub CLI, please run:  gh auth login' },
      ],
      [
        { code: 1, stderr: 'HTTP 401: Bad credentials (https://api.github.com/user)\n' },
        { kind: 'loggedOut', detail: 'HTTP 401: Bad credentials (https://api.github.com/user)' },
      ],
      [
        { code: 1, stderr: 'HTTP 404: Not Found (https://api.github.com/user/repos)\n' },
        { kind: 'inaccessible', detail: 'HTTP 404: Not Found (https://api.github.com/user/repos)', account: null },
      ],
      [
        { code: 1, stdout: graphqlMissing, stderr: 'GraphQL: Could not resolve to a Repository (repository)\n' },
        { kind: 'inaccessible', detail: 'GraphQL: Could not resolve to a Repository (repository)', account: null },
      ],
      [
        { code: 1, stderr: 'HTTP 403: API rate limit exceeded 原样\n' },
        { kind: 'transient', detail: 'HTTP 403: API rate limit exceeded 原样' },
      ],
    ] as const) {
      await double.set({ ...account, failure });
      const choices = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
      assert.deepEqual(choices, { ok: false, error }, error.detail);
      await assert.rejects(f.workbench.bindRepository(project.id, github('octo/tools')), /bindListFailed/);
    }
    double.uninstall();
    const missing = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(!missing.ok);
    assert.equal(missing.error.kind, 'notInstalled');
    await assert.rejects(f.workbench.bindRepository(project.id, github('octo/tools')), /bindListFailed/);
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null, 'a failed list check binds nothing');
  } finally {
    await f.close();
  }
});

test('an unbound project, or one whose directory has no origin on the forge, offers no default', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-no-origin');
  try {
    const { project } = await f.create('Plain');
    const plain = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(plain.ok);
    assert.equal(plain.value.origin, null);
    setOrigin(f.directory, 'https://gitlab.com/octo/tools.git');
    const elsewhere = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(elsewhere.ok);
    assert.equal(elsewhere.value.origin, null);
  } finally {
    await f.close();
  }
});

test('unbinding keeps the project and is stored', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-unbind');
  try {
    const { project } = await f.create('Unbound later');
    await bindListed(f.workbench, project.id, 'octo/tools');
    await f.workbench.unbindRepository(project.id);
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null);
    assert.equal(f.workbench.buildSnapshot().projects[0].name, 'Unbound later');
    await f.workbench.quit();
    const reopened = await Workbench.open(f.directory);
    try {
      assert.equal(reopened.buildSnapshot().projects[0].repository, null, 'the unbinding is stored');
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('saving a project edit leaves its binding as it was, without gh: an unbound project whose origin is listed stays unbound', async context => {
  const double = await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-edit-keeps-binding');
  try {
    setOrigin(f.directory, 'git@github.com:octo/vibebridge.git');
    const unbound = (await f.create('Unbound')).project;
    const boundDirectory = await mkdtemp(join(f.directory, 'bound-'));
    const bound = (await f.create('Bound', boundDirectory)).project;
    await bindListed(f.workbench, bound.id, 'octo/tools');
    const tools = f.workbench.buildSnapshot().projects[1].repository;
    const moved = await mkdtemp(join(f.directory, 'moved-'));
    setOrigin(moved, 'https://github.com/acme/forge.git');
    double.uninstall();

    await f.workbench.editProject(unbound.id, { edit: { name: 'Renamed', directory: f.directory }, restart: false });
    await f.workbench.editProject(bound.id, { edit: { name: 'Moved', directory: moved }, restart: false });
    const expected = [
      ['Renamed', f.directory, null],
      ['Moved', moved, tools],
    ];
    const saved = (workbench: Workbench) =>
      workbench.buildSnapshot().projects.map(item => [item.name, item.directory, item.repository]);
    assert.deepEqual(saved(f.workbench), expected);
    await f.workbench.quit();
    const reopened = await Workbench.open(f.directory);
    try {
      assert.deepEqual(saved(reopened), expected, 'the bindings are stored as they were');
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('deleting a bound project removes it for good', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-delete');
  try {
    const { project } = await f.create('Deleted');
    await bindListed(f.workbench, project.id, 'octo/tools');
    await f.workbench.deleteProject(project.id);
    assert.deepEqual(f.workbench.buildSnapshot().projects, []);
    await f.workbench.quit();
    const reopened = await Workbench.open(f.directory);
    try {
      assert.deepEqual(reopened.buildSnapshot().projects, []);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('the default comes from the origin of the directory the dialog shows, not only the stored one', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-new-directory');
  try {
    const { project } = await f.create('Moving');
    const moved = await mkdtemp(join(f.directory, 'moved-'));
    setOrigin(moved, 'https://github.com/acme/forge.git');
    const choices = await f.workbench.fetchRepositoryChoices(project.id, moved);
    assert.ok(choices.ok);
    assert.equal(choices.value.origin?.path, 'acme/forge');
  } finally {
    await f.close();
  }
});

test('the origin URL matches a listed path in any case and offers it in its listed spelling', async context => {
  await ghDouble(context, account);
  const f = await interactiveWorkbench('repository-case');
  try {
    setOrigin(f.directory, 'https://github.com/OCTO/vibebridge');
    const { project } = await f.create('Cased');
    const choices = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(choices.ok);
    assert.equal(choices.value.origin?.path, 'Octo/VibeBridge');
  } finally {
    await f.close();
  }
});

test("Edit project's note names the new directory's origin only when it points at another repository than the binding", () => {
  const tools = github('octo/tools', '1');
  const other = github('acme/forge', '2');
  const choicesWithOrigin = (origin: RepositoryReference | null): ForgeResult<RepositoryChoices> => ({
    ok: true,
    value: { account: 'octo', origin, repositories: [tools, other] },
  });
  assert.deepEqual(
    findOriginElsewhereThanBinding(tools, choicesWithOrigin(other)),
    other,
    'origin points at another repository',
  );
  for (const [state, bound, choices] of [
    ['unbound', null, choicesWithOrigin(other)],
    ['origin points at the binding', tools, choicesWithOrigin(tools)],
    ['origin points at the binding at a new path', tools, choicesWithOrigin(github('octo/renamed', '1'))],
    ['origin points at no listed repository', tools, choicesWithOrigin(null)],
    ['the list is loading', tools, undefined],
    ['the list cannot be read', tools, { ok: false, error: { kind: 'notInstalled' } }],
  ] as const)
    assert.equal(findOriginElsewhereThanBinding(bound, choices), null, state);
});

const toolsId = 7001;

async function boundToTools(context: test.TestContext, scope: string) {
  const located = { account: 'octo', repositories: [{ id: toolsId, path: 'octo/tools' }, 'acme/forge'] };
  const double = await ghDouble(context, located);
  const f = await interactiveWorkbench(scope);
  const { project } = await f.create('Located');
  await bindListed(f.workbench, project.id, 'octo/tools');
  const bound = () => f.workbench.buildSnapshot().projects[0].repository;
  return { double, f, projectId: project.id, account: located, id: String(toolsId), bound };
}

const askedRepositories = (calls: string[][]) =>
  calls.map(args => {
    if (args[1] !== 'graphql') return `api ${args[1]}`;
    const field = (key: string) => args.find(arg => arg.startsWith(`${key}=`))?.slice(key.length + 1);
    return `graphql ${field('owner')}/${field('name')}`;
  });

test('reads that find the bound repository deleted leave the binding as it was', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'repository-deleted');
  try {
    await double.set({ ...account, repositories: ['acme/forge'] });
    const { failed } = (await showList(f.workbench, projectId)).issues;
    assert.equal(failed?.error.kind, 'inaccessible');
    assert.deepEqual(bound(), github('octo/tools', id));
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
    assert.deepEqual(askedRepositories(await double.calls()), [
      'graphql octo/tools',
      `api repositories/${id}`,
      'graphql octo/tools-x',
    ]);
    assert.deepEqual(bound(), github('octo/tools-x', id));
    const [last] = f.events.filter(event => event.kind === 'snapshot').slice(-1);
    assert.deepEqual(last?.kind === 'snapshot' && last.snapshot.projects[0].repository, github('octo/tools-x', id));
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(reopened.buildSnapshot().projects[0].repository, github('octo/tools-x', id));
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a background update after a rename reads at the current path and leaves the binding as it was', async context => {
  const { double, f, projectId, id, bound, account } = await boundToTools(context, 'binding-kept-in-background');
  try {
    await f.workbench.repositories.sidebar.reportPresence({ visible: true, foreground: false, projectId });
    await showList(f.workbench, projectId);
    await double.set({ ...account, repositories: [{ id: Number(id), path: 'octo/tools-x' }, 'acme/forge'] });
    await double.calls();
    const { issues } = await shownLists(f.workbench, projectId, () =>
      f.workbench.repositories.sidebar.reportPresence({ visible: true, foreground: true, projectId }),
    );
    assert.equal(issues.failed, null);
    assert.ok(
      askedRepositories(await double.calls()).includes('graphql octo/tools-x'),
      'the update read at the current path',
    );
    assert.deepEqual(bound(), github('octo/tools', id));
  } finally {
    await f.close();
  }
});
