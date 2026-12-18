import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { Snapshot, WorkbenchEvent } from '../app/shared/model';
import { buildLayoutBoxes } from '../app/shared/layout';
import { runsOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { firstCapture, lastOf, pidOf } from './support/expected';
import { killUnlessExited } from './support/process-cleanup';
import { cleanUpAfterFailure } from '../app/shared/caught-error';
import { panelCounts } from './support/panel-counts';
import { until } from './support/until';
import { createFakeTerminals, drainQueueBySavingNavigation } from './support/fake-terminal';

test('an added panel enters the tray, leaving the saved layout and existing runs untouched, and closing it removes it', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const terminals = createFakeTerminals();
  let workbench = await Workbench.open(directory, false, terminals);
  try {
    const { project } = await workbench.createProject({
      name: 'Panels',
      directory,
      total: 3,
      counts: panelCounts({ codex: 3 }),
    });
    const terminal = terminals.latest();
    const originalRuns = runsOf(workbench.buildSnapshot());
    const layout = {
      axis: 'column' as const,
      ratio: 0.7,
      first: { panel: project.residentPanels[1].id },
      second: {
        axis: 'row' as const,
        ratio: 0.35,
        first: { panel: project.residentPanels[2].id },
        second: { panel: project.residentPanels[0].id },
      },
    };
    await workbench.saveLayout(project.id, layout);
    const added = await workbench.addPanel(project.id, 'codex');
    assert.equal(added.launch.outcome, 'started');
    const after = workbench.buildSnapshot();
    assert.deepEqual(after.projects[0].layout, layout);
    assert.deepEqual(
      after.projects[0].residentPanels.map(panel => panel.id),
      project.residentPanels.map(panel => panel.id),
    );
    assert.deepEqual(
      after.projects[0].ephemeralPanels.map(panel => [panel.id, panel.type, panel.run?.id]),
      [[added.panel.id, 'codex', added.launch.run.id]],
    );
    assert.deepEqual(
      runsOf(after).filter(run => run.id !== added.launch.run.id),
      originalRuns,
    );
    const second = await workbench.addPanel(project.id, 'codex');
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [added.panel.id, second.panel.id],
      'the tray keeps the order panels were added in',
    );
    await workbench.runs.sendInput(originalRuns[1].id, 'after-add');
    assert.deepEqual(terminal.inputsOf(originalRuns[1].id), ['after-add']);
    await workbench.closePanel(project.id, added.panel.id);
    assert.deepEqual(terminal.stops, [added.launch.run.id]);
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [second.panel.id],
    );
    assert.deepEqual(workbench.buildSnapshot().projects[0].layout, layout);
    assert.deepEqual(
      runsOf(workbench.buildSnapshot()).filter(run => run.id !== second.launch.run.id),
      originalRuns,
    );
    await workbench.quit();
    workbench = await Workbench.open(directory, false, createFakeTerminals());
    assert.deepEqual(
      storedProjects(workbench.buildSnapshot())[0],
      { ...project, layout },
      'only resident panels return; the store holds no tray panels',
    );
    assert.deepEqual(workbench.buildSnapshot().projects[0].ephemeralPanels, []);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('closing a tray panel ends its process and the processes it started, and its run then refuses input', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const workbench = await Workbench.open(directory);
  const events: WorkbenchEvent[] = [];
  workbench.subscribe(event => events.push(event));
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    await workbench.saveSettings(settings);
    const { project } = await workbench.createProject({
      name: 'Panels',
      directory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const added = await workbench.addPanel(project.id, 'codex');
    const output = () =>
      events
        .filter(e => e.kind === 'output' && e.runId === added.launch.run.id)
        .map(e => (e.kind === 'output' ? e.data : ''))
        .join('');
    await until(() => output().includes('READY:'));
    await workbench.runs.sendInput(added.launch.run.id, 'child');
    await until(() => /CHILD:(\d+)/.test(output()));
    const childPid = Number(firstCapture(output(), /CHILD:(\d+)/));
    await workbench.closePanel(project.id, added.panel.id);
    assert.throws(() => process.kill(childPid, 0));
    assert.throws(() => process.kill(pidOf(added.launch.run), 0));
    await assert.rejects(workbench.runs.sendInput(added.launch.run.id, 'stale'), /runInvalid/);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a tray panel whose run exits leaves the tray, and a reopened empty project starts a new run for an added panel', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  let workbench = await Workbench.open(directory, false, createFakeTerminals());
  try {
    const { project } = await workbench.createProject({
      name: 'Empty project',
      directory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const old = runsOf(workbench.buildSnapshot())[0];
    await workbench.closePanel(project.id, project.residentPanels[0].id);
    assert.equal(workbench.buildSnapshot().projects[0].layout, null);
    await workbench.quit();
    const terminals = createFakeTerminals();
    workbench = await Workbench.open(directory, false, terminals);
    await workbench.activateProject(project.id);
    assert.deepEqual(storedProjects(workbench.buildSnapshot())[0].residentPanels, []);
    assert.deepEqual(runsOf(workbench.buildSnapshot()), []);
    const added = await workbench.addPanel(project.id, 'codex');
    assert.notEqual(added.launch.run.id, old.id);
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [added.panel.id],
    );
    terminals.latest().emitEvent({ kind: 'exit', runId: added.launch.run.id });
    await drainQueueBySavingNavigation(workbench);
    assert.deepEqual(workbench.buildSnapshot().projects[0].ephemeralPanels, []);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a tray panel whose Agent exits abnormally right after starting leaves the tray', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const workbench = await Workbench.open(directory);
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.claude = { command: '/usr/bin/false', args: [] };
    await workbench.saveSettings(settings);
    const { project } = await workbench.createProject({
      name: 'Abnormal exit',
      directory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const abnormal = await workbench.addPanel(project.id, 'claude');
    assert.equal(abnormal.launch.outcome, 'started');
    await until(() => workbench.buildSnapshot().projects[0].ephemeralPanels.length === 0);
    await assert.rejects(workbench.runs.sendInput(abnormal.launch.run.id, 'old-input'), /runInvalid/);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('quitting the Workbench preserves panels and layout', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  let workbench = await Workbench.open(directory, false, createFakeTerminals());
  try {
    await workbench.createProject({ name: 'Quit', directory, total: 2, counts: panelCounts({ codex: 2 }) });
    const [project] = storedProjects(workbench.buildSnapshot());
    assert.equal(project.residentPanels.length, 2);
    await workbench.quit();
    workbench = await Workbench.open(directory, false, createFakeTerminals());
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [project]);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('an added panel whose Agent cannot start is withdrawn, and adding succeeds once the command is fixed', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const missingCommand = { command: '/no-such-agent', args: [] };
  let terminals = createFakeTerminals();
  let workbench = await Workbench.open(directory, false, terminals);
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.pi = missingCommand;
    await workbench.saveSettings(settings);
    terminals.latest().missingCommands.add(missingCommand.command);
    await workbench.createProject({ name: 'Withdraw', directory, total: 2, counts: panelCounts({ codex: 2 }) });
    const before = workbench.buildSnapshot();
    const snapshots: Snapshot[] = [];
    workbench.subscribe(event => {
      if (event.kind === 'snapshot') snapshots.push(event.snapshot);
    });
    const failed = await workbench.addPanel(before.projects[0].id, 'pi');
    assert.equal(failed.launch.outcome, 'failed');
    const after = workbench.buildSnapshot();
    assert.deepEqual(after.projects, before.projects, 'panels, runs and processing states are as before the addition');
    assert.deepEqual(lastOf(snapshots).projects, before.projects);
    await workbench.runs.sendInput(runsOf(before)[1].id, 'still-alive');
    assert.deepEqual(terminals.latest().inputsOf(runsOf(before)[1].id), ['still-alive']);
    await workbench.quit();
    terminals = createFakeTerminals();
    workbench = await Workbench.open(directory, false, terminals);
    terminals.latest().missingCommands.add(missingCommand.command);
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), storedProjects(before));
    await workbench.activateProject(before.projects[0].id);
    await workbench.saveSettings({ launchCommands: { ...settings.launchCommands, pi: settings.launchCommands.codex } });
    const fixed = await workbench.addPanel(before.projects[0].id, 'pi');
    assert.equal(fixed.launch.outcome, 'started');
    assert.deepEqual(
      workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [fixed.panel.id],
    );
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('project creation withdraws only the panels whose Agent cannot start, keeping the project even when none start', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const terminals = createFakeTerminals();
  let workbench = await Workbench.open(directory, false, terminals);
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.pi = { command: '/no-such-agent', args: [] };
    await workbench.saveSettings(settings);
    terminals.latest().missingCommands.add('/no-such-agent');
    const partial = await workbench.createProject({
      name: 'Partial',
      directory,
      total: 3,
      counts: panelCounts({ codex: 2, pi: 1 }),
    });
    assert.deepEqual(
      partial.launches.map(launch => launch.outcome),
      ['started', 'started', 'failed'],
    );
    const started = partial.launches.filter(launch => launch.outcome === 'started').map(launch => launch.run.panelId);
    assert.deepEqual(
      partial.project.residentPanels.map(panel => panel.id),
      started,
    );
    assert.deepEqual(
      partial.project.residentPanels.map(panel => panel.type),
      ['codex', 'codex'],
    );
    assert.deepEqual([...buildLayoutBoxes(partial.project.layout).panels.keys()].sort(), [...started].sort());
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [partial.project]);
    assert.ok(runsOf(workbench.buildSnapshot()).every(run => started.includes(run.panelId)));
    await mkdir(resolve(directory, 'none'));
    const none = await workbench.createProject({
      name: 'None',
      directory: resolve(directory, 'none'),
      total: 2,
      counts: panelCounts({ pi: 2 }),
    });
    assert.deepEqual(
      none.launches.map(launch => launch.outcome),
      ['failed', 'failed'],
    );
    assert.deepEqual(none.project.residentPanels, []);
    assert.equal(none.project.layout, null);
    assert.equal(workbench.buildSnapshot().activeProjectId, none.project.id);
    await workbench.quit();
    workbench = await Workbench.open(directory, false, createFakeTerminals());
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [partial.project, none.project]);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('restoring a layout keeps panels whose Agent cannot start', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  let workbench = await Workbench.open(directory, false, createFakeTerminals());
  try {
    const settings = workbench.buildSnapshot().settings;
    const { project } = await workbench.createProject({
      name: 'Restore',
      directory,
      total: 2,
      counts: panelCounts({ codex: 2 }),
    });
    await workbench.saveSettings({
      launchCommands: { ...settings.launchCommands, codex: { command: '/no-such-agent', args: [] } },
    });
    await workbench.quit();
    const terminals = createFakeTerminals();
    workbench = await Workbench.open(directory, false, terminals);
    terminals.latest().missingCommands.add('/no-such-agent');
    await workbench.activateProject(project.id);
    const snapshot = workbench.buildSnapshot();
    assert.deepEqual(storedProjects(snapshot), [project]);
    assert.deepEqual(
      snapshot.projects[0].residentPanels.map(panel => [panel.run?.state, panel.status]),
      [
        ['failed', undefined],
        ['failed', undefined],
      ],
      'a failed launch displays no processing state',
    );
    await workbench.quit();
    workbench = await Workbench.open(directory, false, createFakeTerminals());
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [project]);
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('terminal manager failure cleans up runs without removing saved panel configurations', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  let workbench = await Workbench.open(directory);
  let hostStopped = false;
  let orphanPid = 0;
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    await workbench.saveSettings(settings);
    let output = '';
    workbench.subscribe(event => {
      if (event.kind === 'output') output += event.data;
    });
    const { project } = await workbench.createProject({
      name: 'Fault cleanup',
      directory,
      total: 2,
      counts: panelCounts({ codex: 2 }),
    });
    await mkdir(resolve(directory, 'second'));
    const { project: second } = await workbench.createProject({
      name: 'Background cleanup',
      directory: resolve(directory, 'second'),
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const runs = runsOf(workbench.buildSnapshot());
    await until(() => output.includes('READY:'));
    await workbench.runs.sendInput(runs[0].id, 'host');
    await until(() => /HOST:(\d+)/.test(output));
    await workbench.runs.sendInput(runs[0].id, 'orphan');
    await until(() => /ORPHAN:(\d+)/.test(output));
    orphanPid = Number(firstCapture(output, /ORPHAN:(\d+)/));
    process.kill(Number(firstCapture(output, /HOST:(\d+)/)), 'SIGKILL');
    hostStopped = true;
    await until(() => workbench.buildSnapshot().errors.some(message => message.includes('terminalHostExited')));
    await until(() =>
      [...runs.map(pidOf), orphanPid].every(pid => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }),
    );
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [project, second]);
    assert.ok(runsOf(workbench.buildSnapshot()).every(run => run.state !== 'running'));
    await assert.rejects(workbench.runs.sendInput(runs[0].id, 'after-fault'), /terminalHostExited/);
    await assert.rejects(workbench.quit(), /terminalHostExited/);
    assert.match(await readFile(resolve(directory, 'last-failure.json'), 'utf8'), /SIGKILL/);
    workbench = await Workbench.open(directory);
    hostStopped = false;
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [project, second]);
  } finally {
    if (orphanPid) killUnlessExited(orphanPid);
    if (hostStopped) await cleanUpAfterFailure(workbench.quit());
    else await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('input while a naturally exited run is still being cleaned up is dropped without an error', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const workbench = await Workbench.open(directory);
  let lingerPid = 0;
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    await workbench.saveSettings(settings);
    let output = '';
    const exits: string[] = [];
    workbench.subscribe(event => {
      if (event.kind === 'output') output += event.data;
      if (event.kind === 'exit') exits.push(event.runId);
    });
    await workbench.createProject({
      name: 'Exit cleanup',
      directory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    const [run] = runsOf(workbench.buildSnapshot());
    await until(() => output.includes('READY:'));
    await workbench.runs.sendInput(run.id, 'linger');
    await until(() => /LINGER:(\d+)/.test(output));
    lingerPid = Number(firstCapture(output, /LINGER:(\d+)/));
    await workbench.runs.sendInput(run.id, 'exit');
    await until(() => {
      try {
        process.kill(pidOf(run), 0);
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(runsOf(workbench.buildSnapshot()).find(r => r.id === run.id)?.state, 'running');
    await workbench.runs.sendInput(run.id, 'typed-after-exit');
    await workbench.runs.sendInput(run.id, '\x1b[O');
    await until(() => exits.includes(run.id));
    await until(() => workbench.buildSnapshot().projects[0].residentPanels.length === 0);
    assert.deepEqual(workbench.buildSnapshot().errors, []);
  } finally {
    if (lingerPid) killUnlessExited(lingerPid);
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});
