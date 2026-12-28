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
} from '../app/packages/forge/domain';
import { bindListed, refreshList, showList, shownLists } from './support/bound-workbench';
import { interactiveWorkbench } from './support/interactive-workbench';
import { createFakeForges, forgeErrors, toRepositoryReference, type FakeForgeContent } from './support/fake-forge';
import { createFakeTerminals } from './support/fake-terminal';

const account = {
  account: 'octo',
  repositories: [
    { id: 'R_tools', path: 'octo/tools' },
    { id: 'R_vibebridge', path: 'Octo/VibeBridge' },
    { id: 'R_forge', path: 'acme/forge' },
  ],
  origins: {
    'git@github.com:octo/vibebridge.git': 'Octo/VibeBridge',
    'https://github.com/acme/forge.git': 'acme/forge',
  },
} satisfies FakeForgeContent;
const github = (path: string, id: string): RepositoryReference => ({ forgeId: 'github', host: 'github.com', id, path });

function setOrigin(directory: string, url: string) {
  execFileSync('git', ['init', '-q', directory]);
  execFileSync('git', ['-C', directory, 'remote', 'add', 'origin', url]);
}

async function forgeWorkbench(scope: string, content: FakeForgeContent = account) {
  const { forge, forges } = createFakeForges(content);
  const terminals = createFakeTerminals();
  const f = await interactiveWorkbench(scope, { forges, createTerminal: terminals.createTerminal });
  return {
    ...f,
    forge,
    reopen: () => Workbench.open(f.directory, { forges, createTerminal: terminals.createTerminal }),
  };
}

test('the repository the directory origin points at is offered by default, and binding writes only a repository a fresh list shows', async () => {
  const f = await forgeWorkbench('repository-binding');
  try {
    setOrigin(f.directory, 'git@github.com:octo/vibebridge.git');
    const { project } = await f.create('Bound');
    const [tools, vibeBridge, forge] = account.repositories.map(toRepositoryReference);
    assert.deepEqual(await f.workbench.fetchRepositoryChoices(project.id, f.directory), {
      ok: true,
      value: { account: 'octo', repositories: [tools, vibeBridge, forge], origin: vibeBridge },
    });
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null, 'offering a default does not bind');

    await assert.rejects(
      f.workbench.bindRepository(project.id, { ...tools, id: 'R_unlisted' }),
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
    const reopened = await f.reopen();
    try {
      assert.deepEqual(reopened.buildSnapshot().projects[0].repository, forge);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

for (const error of forgeErrors)
  test(`the repositories to bind fail with the forge's ${error.kind} error unchanged, and binding binds nothing`, async () => {
    const f = await forgeWorkbench(`repository-${error.kind}`);
    try {
      const { project } = await f.create('Failing');
      f.forge.fail(error, 'fetchRepositoryChoices', 'fetchListedRepository');
      assert.deepEqual(await f.workbench.fetchRepositoryChoices(project.id, f.directory), { ok: false, error });
      await assert.rejects(f.workbench.bindRepository(project.id, github('octo/tools', 'R_tools')), /bindListFailed/);
      assert.equal(f.workbench.buildSnapshot().projects[0].repository, null, 'a failed list check binds nothing');
    } finally {
      await f.close();
    }
  });

test('a project whose directory has no origin offers no default', async () => {
  const f = await forgeWorkbench('repository-no-origin');
  try {
    const { project } = await f.create('Plain');
    const plain = await f.workbench.fetchRepositoryChoices(project.id, f.directory);
    assert.ok(plain.ok);
    assert.equal(plain.value.origin, null);
  } finally {
    await f.close();
  }
});

test('unbinding keeps the project and is stored', async () => {
  const f = await forgeWorkbench('repository-unbind');
  try {
    const { project } = await f.create('Unbound later');
    await bindListed(f.workbench, project.id, 'octo/tools');
    await f.workbench.unbindRepository(project.id);
    assert.equal(f.workbench.buildSnapshot().projects[0].repository, null);
    assert.equal(f.workbench.buildSnapshot().projects[0].name, 'Unbound later');
    await f.workbench.quit();
    const reopened = await f.reopen();
    try {
      assert.equal(reopened.buildSnapshot().projects[0].repository, null, 'the unbinding is stored');
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('saving a project edit leaves its binding as it was, without the forge: an unbound project whose origin is listed stays unbound', async () => {
  const f = await forgeWorkbench('repository-edit-keeps-binding');
  try {
    setOrigin(f.directory, 'git@github.com:octo/vibebridge.git');
    const unbound = (await f.create('Unbound')).project;
    const boundDirectory = await mkdtemp(join(f.directory, 'bound-'));
    const bound = (await f.create('Bound', boundDirectory)).project;
    await bindListed(f.workbench, bound.id, 'octo/tools');
    const tools = f.workbench.buildSnapshot().projects[1].repository;
    const moved = await mkdtemp(join(f.directory, 'moved-'));
    setOrigin(moved, 'https://github.com/acme/forge.git');
    f.forge.fail({ kind: 'notInstalled' });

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
    const reopened = await f.reopen();
    try {
      assert.deepEqual(saved(reopened), expected, 'the bindings are stored as they were');
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('deleting a bound project removes it for good', async () => {
  const f = await forgeWorkbench('repository-delete');
  try {
    const { project } = await f.create('Deleted');
    await bindListed(f.workbench, project.id, 'octo/tools');
    await f.workbench.deleteProject(project.id);
    assert.deepEqual(f.workbench.buildSnapshot().projects, []);
    await f.workbench.quit();
    const reopened = await f.reopen();
    try {
      assert.deepEqual(reopened.buildSnapshot().projects, []);
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('the default comes from the origin of the directory the dialog shows, not only the stored one', async () => {
  const f = await forgeWorkbench('repository-new-directory');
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

async function boundToTools(scope: string) {
  const f = await forgeWorkbench(scope);
  const { project } = await f.create('Located');
  await bindListed(f.workbench, project.id, 'octo/tools');
  const bound = () => f.workbench.buildSnapshot().projects[0].repository;
  const renameTools = () => (f.forge.repositories = [{ id: 'R_tools', path: 'octo/tools-x' }, account.repositories[2]]);
  return { f, projectId: project.id, bound, renameTools };
}

test('reads that find the bound repository deleted leave the binding as it was', async () => {
  const { f, projectId, bound } = await boundToTools('repository-deleted');
  try {
    f.forge.repositories = [account.repositories[2]];
    const { failedPage } = (await showList(f.workbench, projectId)).issues;
    assert.equal(failedPage?.error.kind, 'inaccessible');
    assert.deepEqual(bound(), github('octo/tools', 'R_tools'));
  } finally {
    await f.close();
  }
});

test('a manual refresh after a rename writes the current path to the binding, publishes it, and the app reopens at that path', async () => {
  const { f, projectId, bound, renameTools } = await boundToTools('binding-corrected');
  let reopened: Workbench | undefined;
  try {
    await showList(f.workbench, projectId);
    renameTools();
    await refreshList(f.workbench, projectId);
    assert.deepEqual(bound(), github('octo/tools-x', 'R_tools'));
    const [last] = f.events.filter(event => event.kind === 'snapshot').slice(-1);
    assert.deepEqual(
      last?.kind === 'snapshot' && last.snapshot.projects[0].repository,
      github('octo/tools-x', 'R_tools'),
    );
    await f.workbench.quit();
    reopened = await f.reopen();
    assert.deepEqual(reopened.buildSnapshot().projects[0].repository, github('octo/tools-x', 'R_tools'));
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a background update after a rename leaves the binding as it was', async () => {
  const { f, projectId, bound, renameTools } = await boundToTools('binding-kept-in-background');
  try {
    await f.workbench.repositories.sidebar.reportPresence({ visible: true, foreground: false, projectId });
    await showList(f.workbench, projectId);
    renameTools();
    const { issues } = await shownLists(f.workbench, projectId, () =>
      f.workbench.repositories.sidebar.reportPresence({ visible: true, foreground: true, projectId }),
    );
    assert.equal(issues.failedPage, null);
    assert.deepEqual(bound(), github('octo/tools', 'R_tools'));
  } finally {
    await f.close();
  }
});
