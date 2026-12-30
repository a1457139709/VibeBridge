import test from 'node:test';
import assert from 'node:assert/strict';
import { openPanelsWithResidents } from './support/panels';

test('starting created panels withdraws the panels whose Agent cannot start and closes the space they left', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  f.terminal.missingCommands.add(f.launchCommands.pi.command);
  const [started, failed] = await f.createResidentPanels(f.panels, ['codex', 'pi'], f.otherProject.id);
  const launches = await f.panels.startCreatedPanels(f.otherProject.id);
  assert.deepEqual(
    launches.map(launch => [launch.outcome, launch.run.panelId]),
    [
      ['started', started.id],
      ['failed', failed.id],
    ],
  );
  const { residentPanels, layout } = f.panels.buildPanelsView(f.otherProject.id);
  assert.deepEqual(
    residentPanels.map(panel => [panel.id, panel.run?.state]),
    [[started.id, 'running']],
  );
  assert.deepEqual(layout, { panel: started.id });
  const reopened = await f.openPanels();
  assert.deepEqual(reopened.panels.buildPanelsView(f.otherProject.id), {
    residentPanels: [started],
    ephemeralPanels: [],
    layout,
  });
});

test('restored resident panels start once and stay when their Agent cannot start', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  const { panels, terminal } = await f.openPanels();
  const restored = panels.buildPanelsView(f.project.id);
  terminal.missingCommands.add(f.launchCommands.codex.command);
  await panels.startResidentPanelsOnce(f.project.id);
  await panels.startResidentPanelsOnce(f.project.id);
  assert.deepEqual(
    terminal.starts.map(start => start.panelId),
    restored.residentPanels.map(panel => panel.id),
  );
  const { residentPanels, layout } = panels.buildPanelsView(f.project.id);
  assert.deepEqual(
    residentPanels.map(panel => [panel.id, panel.run?.state]),
    [
      [restored.residentPanels[0].id, 'failed'],
      [restored.residentPanels[1].id, 'running'],
    ],
  );
  assert.equal(residentPanels[0].status, undefined);
  assert.deepEqual(layout, restored.layout);
  const reopened = await f.openPanels();
  assert.deepEqual(reopened.panels.buildPanelsView(f.project.id), restored);
});

test('an added panel whose Agent cannot start is withdrawn without substituting another, and adding succeeds once the command is fixed', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  const before = f.view();
  f.terminal.missingCommands.add(f.launchCommands.pi.command);
  const failed = await f.panels.addPanel(f.project.id, 'pi');
  assert.deepEqual([failed.launch.outcome, failed.panel.type], ['failed', 'pi']);
  assert.deepEqual(f.view(), before);
  f.launchCommands.pi = { command: 'fixed-pi', args: [] };
  const fixed = await f.panels.addPanel(f.project.id, 'pi');
  assert.equal(fixed.launch.outcome, 'started');
  assert.deepEqual(
    f.view().ephemeralPanels.map(panel => panel.id),
    [fixed.panel.id],
  );
});

test('a panel whose run exits on its own is removed, from the tray or from the layout', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  const [exiting, remaining] = f.view().residentPanels;
  const { launch } = await f.panels.addPanel(f.project.id, 'pi');
  f.terminal.emitEvent({ kind: 'exit', runId: launch.run.id });
  await f.panels.removePanelOfExitedRun(f.exitedRuns[0]);
  assert.deepEqual(f.view().ephemeralPanels, []);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  await f.panels.removePanelOfExitedRun(f.exitedRuns[1]);
  assert.equal(f.panels.isPanelOpen(exiting.id), false);
  assert.deepEqual([f.view().residentPanels, f.view().layout], [[remaining], { panel: remaining.id }]);
  const { panels } = await f.openPanels();
  assert.deepEqual(panels.buildPanelsView(f.project.id).layout, { panel: remaining.id });
});

test('an exited run that a new run already replaced removes no panel', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  const { launches } = await f.panels.restartResidentPanels(f.project.id);
  await f.panels.removePanelOfExitedRun(f.exitedRuns[0]);
  assert.deepEqual(
    f.view().residentPanels.map(panel => [panel.id, panel.run?.id, panel.run?.state]),
    [[f.launches[0].run.panelId, launches[0].run.id, 'running']],
  );
});

test('an exited run whose project was deleted meanwhile is ignored', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  const deletion = f.panels.prepareDeletion(f.project.id);
  await f.database.write(deletion.statements);
  deletion.applyToMemory();
  await f.panels.removePanelOfExitedRun(f.exitedRuns[0]);
  assert.equal(f.panels.isPanelOpen(f.launches[0].run.panelId), false);
});

test('restarting resident panels does nothing before their first start, and starts nothing when a run cannot be stopped', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  f.terminal.stopAnswer = 'none';
  const refused = await f.panels.restartResidentPanels(f.project.id);
  assert.deepEqual(refused.launches, []);
  assert.match(refused.error ?? '', /projectRestartFailed.*terminalTimeout/);
  assert.equal(f.terminal.starts.length, 1);
  const { panels, terminal } = await f.openPanels();
  assert.deepEqual(await panels.restartResidentPanels(f.project.id), { launches: [] });
  assert.deepEqual(terminal.starts, []);
});
