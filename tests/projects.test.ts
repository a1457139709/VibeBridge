import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { WorkbenchEvent } from '#shared/model';
import { runsOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { firstCapture, pidOf } from './support/expected';
import { panelCounts } from './support/panel-counts';
import { openFakeTerminalWorkbench } from './support/fake-terminal';

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for project output');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('projects keep independent runs in their own directories and input reaches only its target run', async context => {
  const f = await openFakeTerminalWorkbench(context, 'projects');
  const { directory, workbench } = f;
  const secondDirectory = resolve(directory, 'second');
  await mkdir(secondDirectory);
  const create = (name: string, path: string) =>
    workbench.createProject({ name, directory: path, panelCount: 1, panelCountsByType: panelCounts({ codex: 1 }) });
  const { project: first } = await create('First', directory);
  const { project: second } = await create('Second', secondDirectory);
  const terminal = f.terminal();
  const runs = runsOf(workbench.buildSnapshot());
  const firstRun = runs.find(run => run.projectId === first.id);
  const secondRun = runs.find(run => run.projectId === second.id);
  assert.ok(firstRun && secondRun);
  assert.notEqual(firstRun.id, secondRun.id);
  assert.notEqual(firstRun.panelId, secondRun.panelId);
  assert.equal(terminal.directoryOf(firstRun.id), directory);
  assert.equal(terminal.directoryOf(secondRun.id), secondDirectory);
  await workbench.activateProject(first.id);
  await workbench.supervision.sendInput(firstRun.id, 'later');
  await workbench.activateProject(second.id);
  await workbench.supervision.sendInput(secondRun.id, 'second-only');
  assert.deepEqual(terminal.inputsOf(firstRun.id), ['later']);
  assert.deepEqual(terminal.inputsOf(secondRun.id), ['second-only']);
  await Promise.all([
    workbench.activateProject(first.id),
    workbench.activateProject(second.id),
    workbench.activateProject(first.id),
  ]);
  assert.deepEqual(runsOf(workbench.buildSnapshot()), runs);
  await workbench.activateProject(second.id);
  await workbench.closePanel(first.id, first.residentPanels[0].id);
  assert.deepEqual(
    storedProjects(workbench.buildSnapshot()).find(project => project.id === first.id)?.residentPanels,
    [],
  );
  assert.deepEqual(terminal.stops, [firstRun.id]);
  assert.deepEqual(runsOf(workbench.buildSnapshot()), [secondRun]);
});

test('starting the active project after reopening runs its resident panels and leaves other projects stopped', async context => {
  const f = await openFakeTerminalWorkbench(context, 'projects-start-active');
  const secondDirectory = resolve(f.directory, 'second');
  await mkdir(secondDirectory);
  const create = (name: string, path: string) =>
    f.workbench.createProject({ name, directory: path, panelCount: 1, panelCountsByType: panelCounts({ codex: 1 }) });
  const { project: active } = await create('Active', f.directory);
  await create('Other', secondDirectory);
  await f.workbench.activateProject(active.id);
  const reopened = await f.reopen();
  await reopened.startActiveProjectPanels();
  assert.equal(reopened.buildSnapshot().activeProjectId, active.id);
  assert.deepEqual(
    runsOf(reopened.buildSnapshot()).map(run => run.panelId),
    active.residentPanels.map(panel => panel.id),
  );
});

test("projects share a terminal host that keeps delivering a background project's output, and closing a panel ends only its process", async () => {
  const directory = await mkdtemp(resolve('work/projects-'));
  const workbench = await Workbench.open(directory);
  const events: WorkbenchEvent[] = [];
  workbench.subscribe(event => events.push(event));
  const output = (id: string) =>
    events
      .filter(event => event.kind === 'output' && event.runId === id)
      .map(event => (event.kind === 'output' ? event.data : ''))
      .join('');
  try {
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    await workbench.settings.save(settings);
    const secondDirectory = resolve(directory, 'second');
    await mkdir(secondDirectory);
    const create = (name: string, path: string) =>
      workbench.createProject({ name, directory: path, panelCount: 1, panelCountsByType: panelCounts({ codex: 1 }) });
    const { project: first } = await create('First', directory);
    const { project: second } = await create('Second', secondDirectory);
    const runs = runsOf(workbench.buildSnapshot());
    const firstRun = runs.find(run => run.projectId === first.id);
    const secondRun = runs.find(run => run.projectId === second.id);
    assert.ok(firstRun && secondRun);
    await until(
      () => output(firstRun.id).includes(`:${directory}`) && output(secondRun.id).includes(`:${secondDirectory}`),
    );
    for (const run of runs) await workbench.supervision.sendInput(run.id, 'host');
    await until(() => runs.every(run => /HOST:(\d+)/.test(output(run.id))));
    assert.equal(firstCapture(output(firstRun.id), /HOST:(\d+)/), firstCapture(output(secondRun.id), /HOST:(\d+)/));
    await workbench.activateProject(first.id);
    await workbench.supervision.sendInput(firstRun.id, 'later');
    await workbench.activateProject(second.id);
    await until(() => output(firstRun.id).includes('BACKGROUND:completed'));
    await workbench.closePanel(first.id, first.residentPanels[0].id);
    assert.throws(() => process.kill(pidOf(firstRun), 0));
    await workbench.supervision.sendInput(secondRun.id, 'still-running');
    await until(() => output(secondRun.id).includes('INPUT:still-running'));
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});
