import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { testNode } from './support/test-node';
import { panelCounts } from './support/panel-counts';

test('navigation preferences default open and survive project deletion and reopening independently from user settings', async context => {
  const directory = await testDirectory(context, 'navigation-persistence');
  let workbench = await Workbench.open(directory);
  try {
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 212 });
    await workbench.saveSidebar('navigation', { visible: false, width: 318 });
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: false, width: 318 });
    await workbench.quit();
    const settings = JSON.parse(await readFile(`${directory}/settings.json`, 'utf8'));
    assert.equal('navigation' in settings, false);
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: false, width: 318 });
    await workbench.saveSidebar('navigation', { visible: true, width: 318 });
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 318 });
    const launchCommands = workbench.buildSnapshot().settings.launchCommands;
    launchCommands.codex = { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] };
    await workbench.settings.save({ launchCommands });
    const { project } = await workbench.createProject({
      name: 'Navigation persistence',
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    await workbench.deleteProject(project.id);
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 318 });
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 318 });
    assert.equal(workbench.buildSnapshot().projects.length, 0);
  } finally {
    await workbench.quit();
  }
});

test('the navigation width is at least 168px with no upper bound, and an invalid request keeps the saved preferences', async context => {
  const directory = await testDirectory(context, 'navigation-validation');
  const workbench = await Workbench.open(directory);
  try {
    await workbench.saveSidebar('navigation', { visible: false, width: 10000 });
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: false, width: 10000 });
    await workbench.saveSidebar('navigation', { visible: true, width: 0 });
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 168 });
    await assert.rejects(workbench.saveSidebar('navigation', { visible: true, width: NaN }), /navigationInvalid/);
    assert.deepEqual(workbench.buildSnapshot().navigation, { visible: true, width: 168 });
  } finally {
    await workbench.quit();
  }
});
