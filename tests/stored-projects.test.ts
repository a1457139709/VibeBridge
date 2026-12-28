import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Workbench, WorkbenchOpenError } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { panelCounts } from './support/panel-counts';

const project = { id: 'project-a', name: 'Stored' };
const layout = { axis: 'row', ratio: 0.5, first: { panel: 'panel-a' }, second: { panel: 'panel-b' } };

interface StoredWorkbench {
  directory: string;
  file: string;
}

async function storedWorkbench(context: TestContext, scope: string, change: (database: DatabaseSync) => void) {
  const directory = await testDirectory(context, scope);
  await (await Workbench.open(directory)).quit();
  const file = join(directory, 'projects.sqlite');
  const database = new DatabaseSync(file);
  try {
    database
      .prepare('INSERT INTO projects VALUES (?,?,?,?)')
      .run(project.id, project.name, directory, JSON.stringify(layout));
    database.prepare('INSERT INTO panels VALUES (?,?,?,?)').run('panel-a', project.id, 'codex', 0);
    database.prepare('INSERT INTO panels VALUES (?,?,?,?)').run('panel-b', project.id, 'claude', 1);
    change(database);
  } finally {
    database.close();
  }
  return { directory, file };
}

async function assertRejected({ directory, file }: StoredWorkbench, reason: RegExp, details: string[]) {
  const before = await readFile(file);
  const error = await Workbench.open(directory).then(
    async workbench => {
      await workbench.quit();
    },
    (error: unknown) => error,
  );
  assert.ok(error instanceof WorkbenchOpenError, 'the workbench opened');
  assert.match(error.message, reason);
  for (const text of [file, ...details]) assert.ok(error.message.includes(text), `${text} in ${error.message}`);
  assert.deepEqual(await readFile(file), before);
}

test('projects without panels and navigation that was never saved reopen as stored', async context => {
  const directory = await testDirectory(context, 'stored-current-format');
  let workbench = await Workbench.open(directory);
  try {
    const launchCommands = workbench.buildSnapshot().settings.launchCommands;
    launchCommands.codex = { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] };
    await workbench.settings.save({ launchCommands });
    await workbench.createProject({
      name: 'Arranged',
      directory,
      panelCount: 2,
      panelCountsByType: panelCounts({ codex: 2 }),
    });
    await mkdir(join(directory, 'empty'));
    const { project: empty } = await workbench.createProject({
      name: 'Empty',
      directory: join(directory, 'empty'),
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    await workbench.closePanel(empty.id, empty.residentPanels[0].id);
    const stored = storedProjects(workbench.buildSnapshot());
    assert.equal(stored[1].layout, null);
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), stored);
    assert.equal(workbench.buildSnapshot().activeProjectId, empty.id);
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 212 });
  } finally {
    await workbench.quit();
  }
});

test('stored panels and dispatch records read back with their panel types', async context => {
  const { directory } = await storedWorkbench(context, 'stored-panel-types', database =>
    database.exec(`
    INSERT INTO bound_repositories VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools');
    INSERT INTO dispatches_with_skill VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools', 7,
      '2026-01-01T00:00:00Z', 'pi', 'implement', '/skill:implement', 'session-a');`),
  );
  const workbench = await Workbench.open(directory);
  try {
    const [stored] = workbench.buildSnapshot().projects;
    assert.deepEqual(stored.residentPanels, [
      { id: 'panel-a', type: 'codex' },
      { id: 'panel-b', type: 'claude' },
    ]);
    assert.deepEqual(
      stored.dispatchRecords.map(record => [record.issueNumber, record.panelType, record.skill]),
      [[7, 'pi', 'implement']],
    );
  } finally {
    await workbench.quit();
  }
});

test('a stored panel with an unknown Agent type keeps the workbench closed and the database unchanged', async context => {
  const store = await storedWorkbench(context, 'stored-unknown-agent', database =>
    database.prepare('UPDATE panels SET agent=? WHERE id=?').run('gemini', 'panel-b'),
  );
  await assertRejected(store, /projectDataInvalid/, ['panels.agent', project.id, project.name]);
});

test('a stored dispatch record whose panel type cannot receive dispatch keeps the workbench closed and the database unchanged', async context => {
  const store = await storedWorkbench(context, 'stored-undispatchable-record', database =>
    database.exec(`INSERT INTO dispatches_with_skill VALUES ('${project.id}', 'github', 'github.com', '42',
        'octo/tools', 7, '2026-01-01T00:00:00Z', 'gemini', 'implement', '/implement', 'session-a');`),
  );
  await assertRejected(store, /projectDataInvalid/, ['dispatches_with_skill.agent', project.id, project.name]);
});

const blob = Uint8Array.from([0xff]);
for (const [field, change] of [
  ['projects.directory', database => database.prepare('UPDATE projects SET directory=?').run(blob)],
  ['panels.id', database => database.prepare('UPDATE panels SET id=? WHERE id=?').run(blob, 'panel-b')],
  [
    'dispatches_with_skill.issue',
    database =>
      database.exec(`INSERT INTO dispatches_with_skill VALUES ('${project.id}', 'github', 'github.com', '42',
        'octo/tools', 'seven', '2026-01-01T00:00:00Z', 'claude', 'implement', '/implement', 'session-a');`),
  ],
] satisfies [string, (database: DatabaseSync) => void][]) {
  test(`a stored ${field} that is not what its table declares keeps the workbench closed and the database unchanged`, async context => {
    const store = await storedWorkbench(context, 'stored-undeclared-column', change);
    await assertRejected(store, /projectDataInvalid/, [field, project.id, project.name]);
  });
}

for (const [behavior, stored] of [
  ['is not JSON', '{"axis":'],
  ['has an invalid structure', JSON.stringify({ ...layout, ratio: 1 })],
  ['does not place every stored panel', JSON.stringify(layout.first)],
  ['has keys outside the layout format', JSON.stringify({ ...layout, weight: 1 })],
]) {
  test(`a stored layout that ${behavior} keeps the workbench closed and the database unchanged`, async context => {
    const store = await storedWorkbench(context, 'stored-invalid-layout', database =>
      database.prepare('UPDATE projects SET layout=? WHERE id=?').run(stored, project.id),
    );
    await assertRejected(store, /projectDataInvalid/, ['layout', project.id, project.name]);
  });
}

for (const [behavior, stored] of [
  ['misses a field', JSON.stringify({ visible: true })],
  ['has keys outside the navigation format', JSON.stringify({ visible: true, width: 240, pinned: false })],
]) {
  test(`stored navigation preferences that ${behavior} keep the workbench closed and the database unchanged`, async context => {
    const store = await storedWorkbench(context, 'stored-invalid-navigation', database =>
      database.prepare('INSERT INTO project_navigation VALUES (1,?)').run(stored),
    );
    await assertRejected(store, /sidebarDataInvalid/, ['project_navigation']);
  });
}

test('saved navigation preferences reopen as stored', async context => {
  const directory = await testDirectory(context, 'stored-navigation');
  let workbench = await Workbench.open(directory);
  try {
    await workbench.saveSidebar('navigation', { visible: false, width: 260 });
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().navigation, {
      visible: false,
      width: 260,
    });
  } finally {
    await workbench.quit();
  }
});

test('navigation preferences an earlier version stored in the workspace table are dropped; every other stored value stays', async context => {
  const { directory, file } = await storedWorkbench(context, 'stored-workspace-navigation', database =>
    database.exec(`
    ALTER TABLE workspace ADD COLUMN navigation TEXT;
    INSERT INTO workspace (id, active_project, navigation) VALUES (1, '${project.id}', '{"visible":false,"width":300}');
    INSERT INTO forge_sidebar VALUES (1, '{"visible":true,"width":420}');
    INSERT INTO bound_repositories VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools');
    INSERT INTO dispatches_with_skill VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools', 7,
      '2026-01-01T00:00:00Z', 'claude', 'implement', '/implement', 'session-a');`),
  );
  const workbench = await Workbench.open(directory);
  try {
    const snapshot = workbench.buildSnapshot();
    const [stored] = snapshot.projects;
    assert.deepEqual(
      {
        navigation: snapshot.navigation,
        forgeSidebar: snapshot.forgeSidebar,
        activeProjectId: snapshot.activeProjectId,
        name: stored.name,
        residentPanels: stored.residentPanels,
        repository: stored.repository,
        dispatches: stored.dispatchRecords.map(record => [record.issueNumber, record.skill]),
      },
      {
        navigation: { visible: true, width: 212 },
        forgeSidebar: { visible: true, width: 420 },
        activeProjectId: project.id,
        name: project.name,
        residentPanels: [
          { id: 'panel-a', type: 'codex' },
          { id: 'panel-b', type: 'claude' },
        ],
        repository: {
          forgeId: 'github',
          host: 'github.com',
          id: '42',
          path: 'octo/tools',
        },
        dispatches: [[7, 'implement']],
      },
    );
  } finally {
    await workbench.quit();
  }
  const database = new DatabaseSync(file);
  try {
    assert.deepEqual(
      database
        .prepare("SELECT name FROM pragma_table_info('workspace') ORDER BY cid")
        .all()
        .map(column => column.name),
      ['id', 'active_project'],
    );
  } finally {
    database.close();
  }
});

test('a stored active project that is not a project ID keeps the workbench closed and the database unchanged', async context => {
  const store = await storedWorkbench(context, 'stored-invalid-active-project', database =>
    database.prepare('INSERT INTO workspace (id, active_project) VALUES (1,?)').run(blob),
  );
  await assertRejected(store, /workspaceDataInvalid/, ['workspace.active_project']);
});

const storedBinding = ['github', 'github.com', '42', 'group/sub/repo'];
for (const [behavior, row, field] of [
  ['names a forge without an adapter', ['gitlab', 'gitlab.com', '42', 'group/sub/repo'], 'bound_repositories.forge'],
  ['has an empty host', ['github', '', '42', 'group/sub/repo'], 'bound_repositories.host'],
  ['has an empty repository ID', ['github', 'github.com', '', 'group/sub/repo'], 'bound_repositories.repository_id'],
  ['has an empty repository path', ['github', 'github.com', '42', ''], 'bound_repositories.path'],
] as const) {
  test(`a stored Repository Binding that ${behavior} keeps the workbench closed and the database unchanged`, async context => {
    const store = await storedWorkbench(context, 'stored-invalid-binding', database =>
      database.prepare('INSERT INTO bound_repositories VALUES (?,?,?,?,?)').run(project.id, ...row),
    );
    await assertRejected(store, /projectDataInvalid/, [field, project.id, project.name]);
  });
}

test('a stored Repository Binding with a nested repository path reopens as stored', async context => {
  const { directory } = await storedWorkbench(context, 'stored-binding', database =>
    database.prepare('INSERT INTO bound_repositories VALUES (?,?,?,?,?)').run(project.id, ...storedBinding),
  );
  const workbench = await Workbench.open(directory);
  try {
    assert.deepEqual(workbench.buildSnapshot().projects[0].repository, {
      forgeId: 'github',
      host: 'github.com',
      id: '42',
      path: 'group/sub/repo',
    });
  } finally {
    await workbench.quit();
  }
});

test('dispatch records an earlier version stored without their skill are dropped; the project and its binding stay', async context => {
  const repository = { forgeId: 'github', host: 'github.com', id: '42', path: 'octo/tools' };
  const { directory, file } = await storedWorkbench(context, 'stored-without-skill', database =>
    database.exec(`
    CREATE TABLE dispatches (project_id TEXT NOT NULL REFERENCES projects(id), forge TEXT NOT NULL, host TEXT NOT NULL,
      repository_id TEXT NOT NULL, path TEXT NOT NULL, issue INTEGER NOT NULL, dispatched_at TEXT NOT NULL, agent TEXT NOT NULL,
      text TEXT NOT NULL, session_id TEXT NOT NULL);
    INSERT INTO bound_repositories VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools');
    INSERT INTO dispatches VALUES ('${project.id}', 'github', 'github.com', '42', 'octo/tools', 7, '2026-01-01T00:00:00Z',
      'claude', '/implement', 'session-a');`),
  );
  const workbench = await Workbench.open(directory);
  try {
    const [stored] = workbench.buildSnapshot().projects;
    assert.deepEqual([stored.name, stored.repository, stored.dispatchRecords], [project.name, repository, []]);
  } finally {
    await workbench.quit();
  }
  const database = new DatabaseSync(file);
  try {
    assert.equal(
      database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dispatches'").get(),
      undefined,
    );
  } finally {
    database.close();
  }
});

test('dispatch records of a project an earlier version deleted are not read', async context => {
  const { directory } = await storedWorkbench(context, 'dispatches-of-deleted-project', database =>
    database.exec(`
    INSERT INTO dispatches_with_skill VALUES ('project-gone', 'github', 'github.com', '42', 'octo/tools', 7,
      '2026-01-01T00:00:00Z', 'claude', 'implement', '/implement', 'session-a');`),
  );
  const workbench = await Workbench.open(directory);
  try {
    const [stored] = workbench.buildSnapshot().projects;
    assert.deepEqual([stored.name, stored.dispatchRecords], [project.name, []]);
  } finally {
    await workbench.quit();
  }
});

test('bindings and dispatches stored without the repository ID are dropped: the project reopens unbound and can be deleted', async context => {
  const { directory } = await storedWorkbench(context, 'stored-without-repository-id', database =>
    database.exec(`
    CREATE TABLE repository_bindings (project_id TEXT PRIMARY KEY REFERENCES projects(id), forge TEXT NOT NULL, path TEXT NOT NULL);
    CREATE TABLE dispatch_records (project_id TEXT NOT NULL REFERENCES projects(id), forge TEXT NOT NULL, path TEXT NOT NULL,
      issue INTEGER NOT NULL, dispatched_at TEXT NOT NULL, agent TEXT NOT NULL, text TEXT NOT NULL, session_id TEXT NOT NULL);
    INSERT INTO repository_bindings VALUES ('${project.id}', 'github', 'octo/tools');
    INSERT INTO dispatch_records VALUES ('${project.id}', 'github', 'octo/tools', 7, '2026-01-01T00:00:00Z', 'claude', '/implement', 'session-a');`),
  );
  let workbench = await Workbench.open(directory);
  try {
    const [stored] = workbench.buildSnapshot().projects;
    assert.deepEqual([stored.name, stored.repository, stored.dispatchRecords], [project.name, null, []]);
    await workbench.deleteProject(project.id);
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().projects, []);
  } finally {
    await workbench.quit();
  }
});
