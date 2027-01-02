import test from 'node:test';
import assert from 'node:assert/strict';
import type { TerminalEvent } from '#test-support/fake-terminal';
import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
import { openPanelsWithResidents } from './support/panels';

test('starting created panels withdraws the panels whose Agent cannot start and closes the space they left', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  f.terminal.missingCommands.add(f.launchCommands.pi.command);
  const [started, failed] = await f.createResidentPanels(f.panels, ['codex', 'pi'], f.otherProject.id);
  const launches = await f.panels.startCreatedPanels(f.otherProject.id);
  assert.deepEqual(
    launches.map(launch => [launch.outcome, launch.panelId]),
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
    terminal.starts.map(start => start.id),
    panels.buildPanelsView(f.project.id).residentPanels.map(panel => panel.run?.id),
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
  await f.panels.removePanelOfExitedRun(f.exitedRunIds[0]);
  assert.deepEqual(f.view().ephemeralPanels, []);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  await f.panels.removePanelOfExitedRun(f.exitedRunIds[1]);
  assert.equal(f.panels.isPanelOpen(exiting.id), false);
  assert.deepEqual([f.view().residentPanels, f.view().layout], [[remaining], { panel: remaining.id }]);
  const { panels } = await f.openPanels();
  assert.deepEqual(panels.buildPanelsView(f.project.id).layout, { panel: remaining.id });
});

test('an exited run that a new run already replaced removes no panel', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  const { launches } = await f.panels.restartResidentPanels(f.project.id);
  await f.panels.removePanelOfExitedRun(f.exitedRunIds[0]);
  assert.deepEqual(
    f.view().residentPanels.map(panel => [panel.id, panel.run?.id, panel.run?.state]),
    [[f.launches[0].panelId, launches[0].run.id, 'running']],
  );
});

test('an exited run whose project was deleted meanwhile is ignored', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  f.terminal.emitEvent({ kind: 'exit', runId: f.launches[0].run.id });
  const deletion = f.panels.prepareDeletion(f.project.id);
  await f.database.write(deletion.statements);
  deletion.applyToMemory();
  await f.panels.removePanelOfExitedRun(f.exitedRunIds[0]);
  assert.equal(f.panels.isPanelOpen(f.launches[0].panelId), false);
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

test('a restarting panel has no run until the new run appears, then only the new run whatever is still reported of the old one', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  const readShownRuns = () => f.view().residentPanels.map(({ run }) => [run?.id, run?.state]);
  const runsShownDuringLaunch: ReturnType<typeof readShownRuns>[] = [];
  const changeCountsAtLaunch: number[] = [];
  const changeCountBefore = f.countChanges();
  const startRun = f.terminal.startRun.bind(f.terminal);
  f.terminal.startRun = async start => {
    changeCountsAtLaunch.push(f.countChanges());
    runsShownDuringLaunch.push(readShownRuns());
    const run = await startRun(start);
    runsShownDuringLaunch.push(readShownRuns());
    return run;
  };
  const { launches } = await f.panels.restartResidentPanels(f.project.id);
  assert.deepEqual(runsShownDuringLaunch, [[[undefined, undefined]], [[launches[0].run.id, 'running']]]);
  assert.deepEqual(changeCountsAtLaunch, [changeCountBefore + 1]);
  const staleEvents: TerminalEvent[] = [
    { kind: 'started', run: { ...f.launches[0].run, state: 'running' } },
    { kind: 'title', runId: f.launches[0].run.id, title: 'Stale | project' },
    { kind: 'exit', runId: f.launches[0].run.id },
  ];
  for (const event of staleEvents) f.terminal.emitEvent(event);
  assert.deepEqual(readShownRuns(), [[launches[0].run.id, 'running']]);
  assert.deepEqual(f.exitedRunIds, []);
});

test('a restarted run that exits before its launch is confirmed does not bring the stopped run back', async context => {
  const f = await openPanelsWithResidents(context, ['codex']);
  const startRun = f.terminal.startRun.bind(f.terminal);
  const panelsShownAfterExit: ReturnType<typeof f.view>['residentPanels'] = [];
  f.terminal.startRun = async start => {
    const run = await startRun(start);
    f.terminal.emitEvent({ kind: 'exit', runId: run.id });
    panelsShownAfterExit.push(...f.view().residentPanels);
    return run;
  };
  await f.panels.restartResidentPanels(f.project.id);
  assert.deepEqual(panelsShownAfterExit, [{ id: f.launches[0].panelId, type: 'codex' }]);
});

test('a failed stop names the panel by its place among the resident panels', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'claude']);
  f.terminal.stopFailuresByRun.set(f.launches[1].run.id, new Error('still running'));
  const { error } = await f.panels.restartResidentPanels(f.project.id);
  const panelFailure = encodeMessage('panelFailure', { number: 2, reason: toNestedMessage('still running') });
  assert.equal(error, encodeMessage('projectRestartFailed', { reasons: [toNestedMessage(panelFailure)] }));
});

test('a session is located at the panel whose run is on it, until that panel closes', async context => {
  const f = await openPanelsWithResidents(context, ['codex', 'codex']);
  const { panel, launch } = await f.panels.addPanel(f.project.id, 'codex');
  const reportSession = (runId: string, sessionId: string) =>
    f.terminal.reportStatus(runId, { hook_event_name: 'SessionStart', source: 'resume', session_id: sessionId });
  await reportSession(f.launches[1].run.id, 'resident');
  await reportSession(launch.run.id, 'ephemeral');
  assert.deepEqual(f.panels.findPanelLocation('resident'), {
    projectId: f.project.id,
    panelId: f.view().residentPanels[1].id,
  });
  assert.deepEqual(f.panels.findPanelLocation('ephemeral'), { projectId: f.project.id, panelId: panel.id });
  assert.equal(f.panels.findPanelLocation('unknown'), undefined);
  await f.panels.closePanel(f.project.id, panel.id);
  assert.equal(f.panels.findPanelLocation('ephemeral'), undefined);
});
