import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openFakeTerminalWorkbench } from './support/fake-terminal';
import { panelCounts } from './support/panel-counts';
import { storedProjects } from './support/panel-views';

async function openWithOneProject(context: test.TestContext) {
  const opened = await openFakeTerminalWorkbench(context, 'project-creation');
  const buildDraft = (name: string, counts: Parameters<typeof panelCounts>[0]) => ({
    name,
    directory: join(opened.directory, name),
    panelCount: Object.values(counts).reduce((sum, count) => sum + count, 0),
    panelCountsByType: panelCounts(counts),
  });
  for (const name of ['existing', 'added']) await mkdir(join(opened.directory, name));
  const { project: existing } = await opened.workbench.createProject(buildDraft('existing', { codex: 1 }));
  return { opened, existing, buildDraft };
}

for (const table of ['projects', 'workspace', 'panels', 'panel_layouts'])
  test(`a creation whose write to ${table} fails changes nothing, in the app and in the database, and can be retried`, async context => {
    const { opened, existing, buildDraft } = await openWithOneProject(context);
    const { workbench } = opened;
    const snapshotBefore = workbench.buildSnapshot();
    const startCountBefore = opened.terminal().starts.length;
    const database = new DatabaseSync(join(opened.directory, 'projects.sqlite'));
    context.after(() => database.close());
    database.exec(
      `CREATE TRIGGER refuse_creation BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'creation refused'); END`,
    );
    const draft = buildDraft('added', { codex: 1, claude: 1 });
    await assert.rejects(workbench.createProject(draft), /projectStorageFailed.*creation refused/);
    assert.deepEqual(workbench.buildSnapshot(), snapshotBefore);
    assert.equal(opened.terminal().starts.length, startCountBefore);

    const reopened = await opened.reopen();
    assert.deepEqual(storedProjects(reopened.buildSnapshot()), [existing]);
    assert.equal(reopened.buildSnapshot().activeProjectId, existing.id);

    database.exec('DROP TRIGGER refuse_creation');
    const { project: added } = await reopened.createProject(draft);
    assert.deepEqual(storedProjects(reopened.buildSnapshot()), [existing, added]);
    assert.equal(reopened.buildSnapshot().activeProjectId, added.id);
  });

test('an incomplete panel allocation is reported before a missing directory', async context => {
  const { opened, buildDraft } = await openWithOneProject(context);
  await assert.rejects(
    opened.workbench.createProject({ ...buildDraft('missing', { codex: 1 }), panelCount: 2 }),
    /assignmentInvalid/,
  );
});

test('creation keeps the project without the panels that could not start, and a later activation keeps panels that cannot start', async context => {
  const { opened, existing, buildDraft } = await openWithOneProject(context);
  const { command } = opened.workbench.buildSnapshot().settings.launchCommands.pi;
  opened.terminal().missingCommands.add(command);
  const { project, launches } = await opened.workbench.createProject(buildDraft('added', { pi: 2 }));
  assert.deepEqual(
    launches.map(launch => launch.outcome),
    ['failed', 'failed'],
  );
  assert.deepEqual([project.residentPanels, project.layout], [[], null]);
  assert.equal(opened.workbench.buildSnapshot().activeProjectId, project.id);

  const reopened = await opened.reopen();
  opened.terminal().answer = 'failed';
  await reopened.activateProject(existing.id);
  assert.equal(opened.terminal().starts.length, 1);
  assert.deepEqual(storedProjects(reopened.buildSnapshot()), [existing, project]);
});
