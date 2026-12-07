import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import type { Run, WorkbenchEvent } from '../app/shared/model';
import { panelTypeRecord, panelTypes } from '../app/shared/panel-types';
import { testNode } from './support/test-node';
import { pidOf } from './support/expected';
import { panelCounts } from './support/panel-counts';

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for panel operation');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('every panel type is withdrawn when its command cannot start, leaves the tray when its process exits, and ends its process when closed', async () => {
  const directory = await mkdtemp(resolve('work/panels-'));
  const workbench = await Workbench.open(directory);
  try {
    const standIn = { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] };
    const missing = { command: '/no-such-command', args: [] };
    await workbench.saveSettings({ agents: panelTypeRecord(() => standIn) });
    const events: WorkbenchEvent[] = [];
    workbench.subscribe(event => events.push(event));
    const reported = (run: Run) =>
      events.some(event => event.kind === 'output' && event.runId === run.id && event.data.includes('READY:'));
    const { project } = await workbench.createProject({
      name: 'Lifecycle',
      directory,
      total: 1,
      counts: panelCounts({ [panelTypes[0]]: 1 }),
    });
    const tray = () => workbench.snapshot().projects[0].ephemeralPanels.map(panel => panel.id);
    for (const type of panelTypes) {
      await workbench.saveSettings({ agents: panelTypeRecord(() => missing) });
      const failed = await workbench.addPanel(project.id, type);
      assert.equal(failed.launch.outcome, 'failed', `${type} reports the failed launch`);
      assert.deepEqual(tray(), [], `the failed ${type} addition was withdrawn`);
      await workbench.saveSettings({ agents: panelTypeRecord(() => standIn) });
      const exiting = await workbench.addPanel(project.id, type);
      await until(() => reported(exiting.launch.run));
      await workbench.runs.input(exiting.launch.run.id, 'exit');
      await until(() => tray().length === 0);
      const closing = await workbench.addPanel(project.id, type);
      await until(() => reported(closing.launch.run));
      await workbench.closePanel(project.id, closing.panel.id);
      assert.throws(() => process.kill(pidOf(closing.launch.run), 0), `closing ${type} ended its process`);
      assert.deepEqual(tray(), []);
    }
  } finally {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  }
});
