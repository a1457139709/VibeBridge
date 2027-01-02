import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { WorkbenchEvent } from '#shared/snapshot';
import { runsOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { firstCapture, pidOf } from './support/expected';
import { killUnlessExited } from './support/process-cleanup';
import { ignoreCleanupFailure } from '#shared/caught-error';
import { panelCounts } from './support/panel-counts';
import { until } from './support/until';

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
    await workbench.settings.save(settings);
    const { project } = await workbench.createProject({
      name: 'Panels',
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    const added = await workbench.addPanel(project.id, 'codex');
    const output = () =>
      events
        .filter(e => e.kind === 'output' && e.runId === added.launch.run.id)
        .map(e => (e.kind === 'output' ? e.data : ''))
        .join('');
    await until(() => output().includes('READY:'));
    await workbench.supervision.sendInput(added.launch.run.id, 'child');
    await until(() => /CHILD:(\d+)/.test(output()));
    const childPid = Number(firstCapture(output(), /CHILD:(\d+)/));
    await workbench.closePanel(project.id, added.panel.id);
    assert.throws(() => process.kill(childPid, 0));
    assert.throws(() => process.kill(pidOf(added.launch.run), 0));
    await assert.rejects(workbench.supervision.sendInput(added.launch.run.id, 'stale'), /runInvalid/);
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
    await workbench.settings.save(settings);
    const { project } = await workbench.createProject({
      name: 'Abnormal exit',
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    const abnormal = await workbench.addPanel(project.id, 'claude');
    assert.equal(abnormal.launch.outcome, 'started');
    await until(() => workbench.buildSnapshot().projects[0].ephemeralPanels.length === 0);
    await assert.rejects(workbench.supervision.sendInput(abnormal.launch.run.id, 'old-input'), /runInvalid/);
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
    await workbench.settings.save(settings);
    let output = '';
    workbench.subscribe(event => {
      if (event.kind === 'output') output += event.data;
    });
    const { project } = await workbench.createProject({
      name: 'Fault cleanup',
      directory,
      panelCount: 2,
      panelCountsByType: panelCounts({ codex: 2 }),
    });
    await mkdir(resolve(directory, 'second'));
    const { project: second } = await workbench.createProject({
      name: 'Background cleanup',
      directory: resolve(directory, 'second'),
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    const runs = runsOf(workbench.buildSnapshot());
    await until(() => output.includes('READY:'));
    await workbench.supervision.sendInput(runs[0].id, 'host');
    await until(() => /HOST:(\d+)/.test(output));
    await workbench.supervision.sendInput(runs[0].id, 'orphan');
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
    await assert.rejects(workbench.supervision.sendInput(runs[0].id, 'after-fault'), /terminalHostExited/);
    await assert.rejects(workbench.quit(), /terminalHostExited/);
    assert.match(await readFile(resolve(directory, 'last-failure.json'), 'utf8'), /SIGKILL/);
    workbench = await Workbench.open(directory);
    hostStopped = false;
    assert.deepEqual(storedProjects(workbench.buildSnapshot()), [project, second]);
  } finally {
    if (orphanPid) killUnlessExited(orphanPid);
    if (hostStopped) await ignoreCleanupFailure(workbench.quit());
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
    await workbench.settings.save(settings);
    let output = '';
    const exits: string[] = [];
    workbench.subscribe(event => {
      if (event.kind === 'output') output += event.data;
      if (event.kind === 'exit') exits.push(event.runId);
    });
    await workbench.createProject({
      name: 'Exit cleanup',
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ codex: 1 }),
    });
    const [run] = runsOf(workbench.buildSnapshot());
    await until(() => output.includes('READY:'));
    await workbench.supervision.sendInput(run.id, 'linger');
    await until(() => /LINGER:(\d+)/.test(output));
    lingerPid = Number(firstCapture(output, /LINGER:(\d+)/));
    await workbench.supervision.sendInput(run.id, 'exit');
    await until(() => {
      try {
        process.kill(pidOf(run), 0);
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(runsOf(workbench.buildSnapshot()).find(r => r.id === run.id)?.state, 'running');
    await workbench.supervision.sendInput(run.id, 'typed-after-exit');
    await workbench.supervision.sendInput(run.id, '\x1b[O');
    await until(() => exits.includes(run.id));
    await until(() => workbench.buildSnapshot().projects[0].residentPanels.length === 0);
    assert.deepEqual(workbench.buildSnapshot().errors, []);
  } finally {
    if (lingerPid) killUnlessExited(lingerPid);
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});
