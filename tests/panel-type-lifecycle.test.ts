import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { Run, WorkbenchEvent } from '../app/shared/model';
import { buildPanelTypeRecord, panelTypes } from '../app/shared/panel-types';
import { testNode } from './support/test-node';
import { pidOf } from './support/expected';
import { panelCounts } from './support/panel-counts';
import { until } from './support/until';
import { createFakeTerminals, drainQueueBySavingNavigation } from './support/fake-terminal';

test('every panel type is withdrawn when its command cannot start, leaves the tray when its run exits, and stops its run when closed', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, false, terminals);
  try {
    const standIn = { command: 'agent', args: [] };
    const missingCommand = { command: '/no-such-command', args: [] };
    await workbench.saveSettings({ launchCommands: buildPanelTypeRecord(() => standIn) });
    const { project } = await workbench.createProject({
      name: 'Lifecycle',
      directory,
      total: 1,
      counts: panelCounts({ [panelTypes[0]]: 1 }),
    });
    const terminal = terminals.latest();
    terminal.missingCommands.add(missingCommand.command);
    const trayPanelIds = () => workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id);
    for (const type of panelTypes) {
      await workbench.saveSettings({ launchCommands: buildPanelTypeRecord(() => missingCommand) });
      const failed = await workbench.addPanel(project.id, type);
      assert.equal(failed.launch.outcome, 'failed', `${type} reports the failed launch`);
      assert.deepEqual(trayPanelIds(), [], `the failed ${type} addition was withdrawn`);
      await workbench.saveSettings({ launchCommands: buildPanelTypeRecord(() => standIn) });
      const toExit = await workbench.addPanel(project.id, type);
      terminal.emitEvent({ kind: 'exit', runId: toExit.launch.run.id });
      await drainQueueBySavingNavigation(workbench);
      assert.deepEqual(trayPanelIds(), [], `the exited ${type} left the tray`);
      const toClose = await workbench.addPanel(project.id, type);
      await workbench.closePanel(project.id, toClose.panel.id);
      assert.equal(terminal.stops.at(-1), toClose.launch.run.id, `closing ${type} stopped its run`);
      assert.deepEqual(trayPanelIds(), []);
    }
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});

test('closing a panel of every type ends its process', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const workbench = await Workbench.open(directory);
  try {
    const standIn = { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] };
    await workbench.saveSettings({ launchCommands: buildPanelTypeRecord(() => standIn) });
    const events: WorkbenchEvent[] = [];
    workbench.subscribe(event => events.push(event));
    const reportedReady = (run: Run) =>
      events.some(event => event.kind === 'output' && event.runId === run.id && event.data.includes('READY:'));
    const { project } = await workbench.createProject({
      name: 'Lifecycle',
      directory,
      total: 1,
      counts: panelCounts({ [panelTypes[0]]: 1 }),
    });
    for (const type of panelTypes) {
      const toClose = await workbench.addPanel(project.id, type);
      await until(() => reportedReady(toClose.launch.run));
      await workbench.closePanel(project.id, toClose.panel.id);
      assert.throws(() => process.kill(pidOf(toClose.launch.run), 0), `closing ${type} ended its process`);
    }
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});
