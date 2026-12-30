import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { testDirectory } from './support/directory';
import { openFakeTerminalWorkbenchAt } from './support/fake-terminal';

async function createDatabaseWithProjectLayouts(context: TestContext) {
  const directory = await testDirectory(context, 'stored-layout-upgrade');
  await mkdir(join(directory, 'empty'));
  const file = join(directory, 'projects.sqlite');
  const database = new DatabaseSync(file);
  const savedLayout = {
    axis: 'row',
    ratio: 0.8,
    first: { panel: 'panel-c' },
    second: { axis: 'row', ratio: 0.3, first: { panel: 'panel-b' }, second: { panel: 'panel-a' } },
  };
  database.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, layout TEXT);
    CREATE TABLE panels (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), agent TEXT NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK(id=1), active_project TEXT);
    CREATE TABLE bound_repositories (project_id TEXT PRIMARY KEY REFERENCES projects(id), forge TEXT NOT NULL, host TEXT NOT NULL,
      repository_id TEXT NOT NULL, path TEXT NOT NULL);
    CREATE TABLE dispatches_with_skill (project_id TEXT NOT NULL, forge TEXT NOT NULL, host TEXT NOT NULL,
      repository_id TEXT NOT NULL, path TEXT NOT NULL, issue INTEGER NOT NULL, dispatched_at TEXT NOT NULL, agent TEXT NOT NULL,
      skill TEXT NOT NULL, text TEXT NOT NULL, session_id TEXT NOT NULL);
    INSERT INTO projects VALUES ('arranged', 'Arranged', '${directory}', '${JSON.stringify(savedLayout)}');
    INSERT INTO projects VALUES ('empty', 'Empty', '${join(directory, 'empty')}', 'null');
    INSERT INTO panels VALUES ('panel-a', 'arranged', 'codex', 0), ('panel-b', 'arranged', 'claude', 1),
      ('panel-c', 'arranged', 'pi', 2);
    INSERT INTO workspace VALUES (1, 'arranged');
    INSERT INTO bound_repositories VALUES ('arranged', 'github', 'github.com', '42', 'octo/tools');
    INSERT INTO dispatches_with_skill VALUES ('arranged', 'github', 'github.com', '42', 'octo/tools', 7,
      '2026-01-01T00:00:00Z', 'claude', 'implement', '/implement', 'session-a');`);
  database.close();
  return { directory, file };
}

test('layouts an earlier version stored with their projects are dropped: panels take the default layout and everything else stays', async context => {
  const { directory, file } = await createDatabaseWithProjectLayouts(context);
  const workbench = await openFakeTerminalWorkbenchAt(directory);
  try {
    const { projects, activeProjectId } = workbench.buildSnapshot();
    const [arranged] = projects;
    assert.equal(activeProjectId, 'arranged');
    assert.deepEqual(
      projects.map(project => [project.id, project.name, project.directory]),
      [
        ['arranged', 'Arranged', directory],
        ['empty', 'Empty', join(directory, 'empty')],
      ],
    );
    assert.deepEqual(arranged.residentPanels, [
      { id: 'panel-a', type: 'codex' },
      { id: 'panel-b', type: 'claude' },
      { id: 'panel-c', type: 'pi' },
    ]);
    assert.deepEqual(arranged.layout, {
      axis: 'column',
      ratio: 0.58,
      first: { panel: 'panel-a' },
      second: { axis: 'row', ratio: 0.5, first: { panel: 'panel-b' }, second: { panel: 'panel-c' } },
    });
    assert.deepEqual([projects[1].residentPanels, projects[1].layout], [[], null]);
    assert.deepEqual(arranged.repository, { forgeId: 'github', host: 'github.com', id: '42', path: 'octo/tools' });
    assert.deepEqual(
      arranged.dispatchRecords.map(record => [record.issueNumber, record.skill, record.sessionId]),
      [[7, 'implement', 'session-a']],
    );
  } finally {
    await workbench.quit();
  }
  const database = new DatabaseSync(file);
  try {
    assert.deepEqual(
      database
        .prepare("SELECT name FROM pragma_table_info('projects') ORDER BY cid")
        .all()
        .map(column => column.name),
      ['id', 'name', 'directory'],
    );
  } finally {
    database.close();
  }
});
