import { encodeMessage, encodeReference } from '../app/shared/messages';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import type { WorkbenchEvent } from '../app/shared/model';
import { runsOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { pidOf } from './support/expected';
import { cleanUpAfterFailure } from '../app/shared/caught-error';
import { buildPanelTypeRecord, panelTypes } from '../app/shared/panel-types';
import { panelCounts } from './support/panel-counts';
import { createFakeTerminals, drainQueueBySavingNavigation } from './support/fake-terminal';
import { alive } from './support/interactive-workbench';

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for terminal output');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('project creation rejects incomplete allocation and invalid directories without creating projects', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-project-validation');
  const workbench = await Workbench.open(dataDirectory, false, createFakeTerminals());
  try {
    const draft = { name: 'Example', directory: dataDirectory, total: 3, counts: panelCounts({}) };
    await assert.rejects(workbench.createProject(draft), /assignmentInvalid/);
    await assert.rejects(
      workbench.createProject({
        ...draft,
        total: 1,
        counts: panelCounts({ codex: 1 }),
        directory: `${dataDirectory}/missing`,
      }),
      { message: encodeReference({ id: 'directoryInvalid' }) },
    );
    await assert.rejects(
      workbench.createProject({ ...draft, name: ' ', total: 1, counts: panelCounts({ codex: 1 }) }),
      /nameRequired|nameControls/,
    );
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = { command: '/no-such-test-agent', args: [] };
    await workbench.saveSettings(settings);
    for (const name of ['Manual\u001bname', 'Manual\nname', 'Manual\u2028name']) {
      await assert.rejects(
        workbench.createProject({ ...draft, name, total: 1, counts: panelCounts({ codex: 1 }) }),
        /nameControls/,
      );
    }
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), []);
    assert.deepEqual(runsOf(workbench.buildSnapshot()), []);
  } finally {
    await workbench.quit();
  }
});

test('confirmed projects start one run per panel type in the selected directory and route input and size to that run only', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-input-routing');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(dataDirectory, false, terminals);
  try {
    const { project } = await workbench.createProject({
      name: 'Every agent',
      directory: dataDirectory,
      total: panelTypes.length,
      counts: buildPanelTypeRecord(() => 1),
    });
    const terminal = terminals.latest();
    assert.deepEqual(
      project.residentPanels.map(p => p.type),
      panelTypes,
    );
    const runs = runsOf(workbench.buildSnapshot());
    assert.equal(runs.length, panelTypes.length);
    assert.equal(new Set(runs.map(r => r.id)).size, panelTypes.length);
    assert.deepEqual(
      runs.map(run => terminal.directoryOf(run.id)),
      runs.map(() => dataDirectory),
    );
    await workbench.runs.sendInput(runs[1].id, 'unique-target');
    await workbench.runs.resize(runs[1].id, { cols: 93, rows: 27 });
    assert.deepEqual(terminal.inputs, [{ runId: runs[1].id, data: 'unique-target' }]);
    assert.deepEqual(terminal.sizes, [{ runId: runs[1].id, size: { cols: 93, rows: 27 } }]);
    assert.deepEqual(await workbench.inspectDirectory(`${dataDirectory}/.`), {
      ok: false,
      problem: { kind: 'duplicate', projectId: project.id, projectName: 'Every agent' },
    });
    await assert.rejects(
      workbench.createProject({
        name: 'Duplicate',
        directory: dataDirectory,
        total: 1,
        counts: panelCounts({ codex: 1 }),
      }),
      { message: encodeReference({ id: 'duplicateCreate', values: { name: 'Every agent' } }) },
    );
    terminal.emitEvent({ kind: 'exit', runId: runs[1].id });
    await drainQueueBySavingNavigation(workbench);
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].residentPanels.map(panel => panel.id),
      project.residentPanels.filter((_, index) => index !== 1).map(panel => panel.id),
    );
  } finally {
    await workbench.quit();
  }
});

test('a run that exits on its own is cleaned up so later input to it is rejected', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-stale-input');
  const workbench = await Workbench.open(dataDirectory);
  const events: WorkbenchEvent[] = [];
  const unsubscribe = workbench.subscribe(event => events.push(event));
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] };
    await workbench.saveSettings(settings);
    await workbench.createProject({
      name: 'Exiting',
      directory: dataDirectory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const [run] = runsOf(workbench.buildSnapshot());
    const output = () =>
      events
        .filter(e => e.kind === 'output' && e.runId === run.id)
        .map(e => (e.kind === 'output' ? e.data : ''))
        .join('');
    await until(() => output().includes('READY:'));
    await workbench.runs.sendInput(run.id, 'exit');
    await until(() => workbench.buildSnapshot().projects[0].residentPanels.length === 0);
    assert.equal(alive(pidOf(run)), false);
    await assert.rejects(workbench.runs.sendInput(run.id, 'stale'), /runInvalid/);
  } finally {
    unsubscribe();
    await workbench.quit();
  }
});

test('quit ends runs and their detached children without waiting for the force deadline', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-quit-cleanup');
  const workbench = await Workbench.open(dataDirectory);
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    await workbench.saveSettings(settings);
    const events: WorkbenchEvent[] = [];
    workbench.subscribe(event => events.push(event));
    await workbench.createProject({
      name: 'Persistent',
      directory: dataDirectory,
      total: 2,
      counts: panelCounts({ codex: 2 }),
    });
    const oldRuns = runsOf(workbench.buildSnapshot());
    await until(() => events.some(e => e.kind === 'output' && e.data.includes('READY:')));
    await workbench.runs.sendInput(oldRuns[0].id, 'child');
    let childPid = 0;
    await until(() => {
      const output = events
        .filter(e => e.kind === 'output')
        .map(e => (e.kind === 'output' ? e.data : ''))
        .join('');
      childPid = Number(output.match(/CHILD:(\d+)/)?.[1]);
      return !!childPid;
    });
    const quitStarted = Date.now();
    await workbench.quit();
    assert.ok(Date.now() - quitStarted < 1800, 'cooperative runs should not wait for the two-second force deadline');
    for (const pid of [...oldRuns.map(pidOf), childPid]) assert.throws(() => process.kill(pid, 0));
    const reopened = await Workbench.open(dataDirectory);
    try {
      await assert.rejects(reopened.runs.sendInput(oldRuns[0].id, 'old-run'), /runInvalid/);
    } finally {
      await reopened.quit();
    }
  } finally {
    await workbench.quit();
  }
});

test('quit preserves the saved workspace, and reopening starts new runs for it', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-quit');
  let workbench = await Workbench.open(dataDirectory, false, createFakeTerminals());
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = { command: 'agent', args: [] };
    await workbench.saveSettings(settings);
    const { project } = await workbench.createProject({
      name: 'Persistent',
      directory: dataDirectory,
      total: 2,
      counts: panelCounts({ codex: 2 }),
    });
    const oldRuns = runsOf(workbench.buildSnapshot());
    const layout = {
      axis: 'row' as const,
      ratio: 0.7,
      first: { panel: project.residentPanels[1].id },
      second: { panel: project.residentPanels[0].id },
    };
    const saving = workbench.saveLayout(project.id, layout);
    await workbench.quit();
    await saving;
    workbench = await Workbench.open(dataDirectory, false, createFakeTerminals());
    assert.equal(workbench.buildSnapshot().activeProjectId, project.id);
    assert.deepEqual(workbench.buildSnapshot().projects[0].layout, layout);
    assert.deepEqual(storedProjects(workbench.buildSnapshot())[0].residentPanels, project.residentPanels);
    assert.deepEqual(workbench.buildSnapshot().settings, settings);
    await workbench.activateProject(project.id);
    const newRuns = runsOf(workbench.buildSnapshot());
    assert.equal(newRuns.length, 2);
    assert.ok(newRuns.every(r => !oldRuns.some(old => old.id === r.id)));
    await workbench.closePanel(project.id, project.residentPanels[0].id);
    await workbench.quit();
    workbench = await Workbench.open(dataDirectory, false, createFakeTerminals());
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].residentPanels.map(p => p.id),
      [project.residentPanels[1].id],
    );
  } finally {
    await workbench.quit();
  }
});

test('the panel limit counts resident and tray panels together, and a failed launch is reported without substituting another Agent', async context => {
  const dataDirectory = await testDirectory(context, 'workbench-panel-limit');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(dataDirectory, false, terminals);
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.pi = { command: 'pi-agent', args: [] };
    await workbench.saveSettings(settings);
    const { project, launches } = await workbench.createProject({
      name: 'Limit',
      directory: dataDirectory,
      total: 8,
      counts: panelCounts({ pi: 8 }),
    });
    assert.ok(launches.every(launch => launch.outcome === 'started'));
    const trayPanels = [await workbench.addPanel(project.id, 'pi'), await workbench.addPanel(project.id, 'pi')];
    assert.ok(trayPanels.every(added => added.launch.outcome === 'started'));
    await assert.rejects(workbench.addPanel(project.id, 'codex'), /panelLimit/);
    await workbench.closePanel(project.id, trayPanels[0].panel.id);
    const additions = await Promise.allSettled([
      workbench.addPanel(project.id, 'pi'),
      workbench.addPanel(project.id, 'pi'),
    ]);
    assert.equal(additions.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = additions.find(result => result.status === 'rejected');
    assert.ok(rejected?.status === 'rejected');
    assert.match(rejected.reason.message, /panelLimit/);
    const counts = () => {
      const view = workbench.buildSnapshot().projects[0];
      return [view.residentPanels.length, view.ephemeralPanels.length];
    };
    assert.deepEqual(counts(), [8, 2]);
    terminals.latest().missingCommands.add('/no-such-agent');
    await workbench.saveSettings({
      launchCommands: { ...settings.launchCommands, codex: { command: '/no-such-agent', args: [] } },
    });
    await workbench.closePanel(project.id, project.residentPanels[1].id);
    const failed = await workbench.addPanel(project.id, 'codex');
    assert.equal(failed.launch.outcome, 'failed');
    assert.equal(failed.panel.type, 'codex');
    assert.deepEqual(counts(), [7, 2]);
    assert.ok(workbench.buildSnapshot().projects[0].ephemeralPanels.every(panel => panel.type === 'pi'));
  } finally {
    await workbench.quit();
  }
});

test('damaged configuration is reported and preserved instead of being overwritten on quit', async context => {
  const directory = await testDirectory(context, 'workbench-damaged-settings');
  const damaged = '{ accidentally truncated';
  await writeFile(`${directory}/settings.json`, damaged);
  const workbench = await Workbench.open(directory, false, createFakeTerminals());
  try {
    assert.match(workbench.buildSnapshot().errors.join('\n'), /settingsReadFailed/);
    assert.deepEqual(await workbench.saveSettings(workbench.buildSnapshot().settings), {
      ok: false,
      kind: 'storage',
      message: encodeMessage('settingsUnreadable'),
    });
    await assert.rejects(workbench.quit(), /settingsUnreadable/);
    assert.equal(await readFile(`${directory}/settings.json`, 'utf8'), damaged);
  } finally {
    await cleanUpAfterFailure(workbench.quit());
  }
});

test('a project database read failure does not overwrite the existing user configuration', async context => {
  const directory = await testDirectory(context, 'workbench-damaged-storage');
  const settings =
    '{ "theme": "dark", "launchCommands": { "codex": { "command": "custom-codex", "args": [] }, "claude": { "command": "claude", "args": [] }, "pi": { "command": "pi", "args": [] } } }';
  await writeFile(`${directory}/settings.json`, settings);
  await writeFile(`${directory}/projects.sqlite`, 'damaged database');
  await assert.rejects(Workbench.open(directory));
  assert.equal(await readFile(`${directory}/settings.json`, 'utf8'), settings);
});
