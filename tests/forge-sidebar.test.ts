import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';

test('the forge sidebar starts closed, and its open state and width are shared by the whole app and restored on reopening', async context => {
  const directory = await testDirectory(context, 'forge-sidebar-persistence');
  let workbench = await Workbench.open(directory);
  try {
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: false, width: 380 });
    await workbench.saveSidebar('forgeSidebar', { visible: true, width: 420 });
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: true, width: 420 });
    assert.deepEqual(
      workbench.buildSnapshot().navigation,
      { visible: true, width: 212 },
      'project navigation keeps its own preferences',
    );
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: true, width: 420 });
  } finally {
    await workbench.quit();
  }
});

test('the forge sidebar width is at least 300px with no upper bound, and an invalid request keeps the saved preferences', async context => {
  const directory = await testDirectory(context, 'forge-sidebar-validation');
  const workbench = await Workbench.open(directory);
  try {
    await workbench.saveSidebar('forgeSidebar', { visible: true, width: 10000 });
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: true, width: 10000 });
    await workbench.saveSidebar('forgeSidebar', { visible: false, width: 0 });
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: false, width: 300 });
    await assert.rejects(workbench.saveSidebar('forgeSidebar', { visible: true, width: NaN }), /forgeSidebarInvalid/);
    assert.deepEqual(workbench.buildSnapshot().forgeSidebar, { visible: false, width: 300 });
  } finally {
    await workbench.quit();
  }
});

test('unreadable stored forge sidebar preferences fail opening and leave the file untouched', async context => {
  const directory = await testDirectory(context, 'forge-sidebar-invalid');
  const workbench = await Workbench.open(directory);
  await workbench.saveSidebar('forgeSidebar', { visible: true, width: 400 });
  await workbench.quit();
  const db = new DatabaseSync(`${directory}/projects.sqlite`);
  db.prepare('UPDATE forge_sidebar SET preferences=?').run('{"visible":"yes","width":400}');
  db.close();
  await assert.rejects(Workbench.open(directory), /forge_sidebar/);
  const reread = new DatabaseSync(`${directory}/projects.sqlite`);
  assert.equal(
    reread.prepare('SELECT preferences FROM forge_sidebar').get()?.preferences,
    '{"visible":"yes","width":400}',
  );
  reread.close();
});
