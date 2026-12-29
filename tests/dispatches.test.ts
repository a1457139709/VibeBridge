import test from 'node:test';
import assert from 'node:assert/strict';
import type { Dispatches } from '../app/main/dispatch/dispatches';
import { encodeMessage, toNestedMessage } from '#shared/messages';
import type { DispatchPanel } from '#shared/dispatch/dispatch-request';
import { RunState } from '#shared/model';
import { buildFakeRepository, createDispatchesFixture, toPastedInput } from './support/dispatches';
import { until } from './support/until';

const listLocatedIssues = (dispatches: Dispatches, projectId: string) =>
  dispatches.buildDispatchRecordViews(projectId).map(({ issueNumber, location }) => [issueNumber, location]);

const listRecordedSessions = (dispatches: Dispatches, projectId: string) =>
  dispatches.buildDispatchRecordViews(projectId).map(({ issueNumber, sessionId }) => [issueNumber, sessionId]);

async function dispatchToSession(context: test.TestContext) {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  const result = await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id));
  const location = { projectId: f.project.id, panelId: panel.id };
  return { ...f, panel, result, location };
}

test("a dispatch to an existing panel types the project's issue link into its run and is recorded on its session", async context => {
  const f = await dispatchToSession(context);
  assert.deepEqual(f.result, { method: 'submit', panelId: f.panel.id });
  assert.equal(
    f.runs.readInput(f.panel.run.id),
    `${toPastedInput('/implement https://github.com/octo/tools/issues/7')}\r`,
  );
  const [{ dispatchedAt, ...record }, ...others] = f.dispatches.buildDispatchRecordViews(f.project.id);
  assert.ok(!Number.isNaN(Date.parse(dispatchedAt)));
  assert.deepEqual(record, {
    issueNumber: 7,
    panelType: 'claude',
    skill: 'implement',
    sessionId: 'session',
    location: f.location,
  });
  assert.deepEqual(others, []);
});

test('a dispatch to a new panel opens it in the project with the instruction, and is located there before a session appears', async context => {
  const f = await createDispatchesFixture(context);
  const { panelId } = await f.dispatches.dispatchIssue(f.project.id, {
    ...f.buildRequest(''),
    dispatchPanel: { kind: 'new', panelType: 'codex' },
  });
  const [panel] = f.project.panels;
  assert.equal(panel.id, panelId);
  assert.equal(f.findInitialInstruction(panel.run.id), '$implement https://github.com/octo/tools/issues/7');
  assert.equal(f.runs.readInput(panel.run.id), '', 'nothing is typed into a panel launched with the instruction');
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[7, { projectId: f.project.id, panelId }]]);
});

const filledInstruction = toPastedInput('/implement https://github.com/octo/tools/issues/7');

test('filling a new panel sends the instruction on its first ready report, without pressing Enter', async context => {
  const f = await createDispatchesFixture(context);
  const result = await f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest());
  const [panel] = f.project.panels;
  assert.deepEqual(result, { method: 'fill', panelId: panel.id });
  assert.equal(f.findInitialInstruction(panel.run.id), undefined);
  assert.equal(f.runs.readInput(panel.run.id), '');
  await f.runs.reportReady(panel.run.id);
  await f.runs.reportReady(panel.run.id);
  assert.equal(f.runs.readInput(panel.run.id), filledInstruction);
  assert.deepEqual(f.errors, []);
});

test('filling a new panel that has already reported ready sends the instruction directly', async context => {
  const f = await createDispatchesFixture(context);
  f.setPanelLaunchedCallback(run => f.runs.reportReady(run.id));
  await f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest());
  assert.equal(f.runs.readInput(f.project.panels[0].run.id), filledInstruction);
});

test('filling a new panel that can no longer report ready fails, keeps the panel and leaves no dispatch', async context => {
  const f = await createDispatchesFixture(context);
  f.setPanelLaunchedCallback(run => f.runs.endRun(run.id));
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest()), {
    message: encodeMessage('dispatchNotFilled'),
  });
  assert.equal(f.project.panels.length, 1);
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
  assert.deepEqual((await f.reopenDispatches()).buildDispatchRecordViews(f.project.id), []);
});

test('a refused fill of a new panel leaves no dispatch even when a session appears in the panel later', async context => {
  const f = await createDispatchesFixture(context);
  f.setPanelLaunchedCallback(async run => f.runs.loseReadyReports(run.id));
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest()), {
    message: encodeMessage('dispatchNotFilled'),
  });
  const [panel] = f.project.panels;
  f.runs.reportSession(panel.run.id, 'later');
  await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id, 8));
  const location = { projectId: f.project.id, panelId: panel.id };
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[8, location]]);
  assert.deepEqual(listLocatedIssues(await f.reopenDispatches(), f.project.id), [[8, location]]);
});

test('a new panel whose run ends before it is ready reports nothing and leaves no dispatch', async context => {
  const f = await createDispatchesFixture(context);
  await f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest());
  await f.runs.endRun(f.project.panels[0].run.id);
  await until(() => f.dispatches.buildDispatchRecordViews(f.project.id).length === 0);
  assert.deepEqual(f.errors, []);
  assert.deepEqual((await f.reopenDispatches()).buildDispatchRecordViews(f.project.id), []);
});

test('a failure to send the instruction after the new panel is ready is reported as an error', async context => {
  const f = await createDispatchesFixture(context);
  await f.dispatches.dispatchIssue(f.project.id, f.buildFillNewPanelRequest());
  f.runs.inputFailure = new Error('input refused');
  await f.runs.reportReady(f.project.panels[0].run.id);
  await until(() => f.errors.length > 0);
  assert.deepEqual(f.errors, ['input refused']);
});

test('a new panel that fails to launch fails the dispatch and leaves no dispatch', async context => {
  const f = await createDispatchesFixture(context);
  f.failLaunches();
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest()), {
    message: encodeMessage('launchFailed'),
  });
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
  assert.deepEqual((await f.reopenDispatches()).buildDispatchRecordViews(f.project.id), []);
});

test('a new panel whose launch is unconfirmed reports the reason, and its dispatch still waits for the first session', async context => {
  const f = await createDispatchesFixture(context);
  const reason = encodeMessage('launchUnconfirmed', { reason: toNestedMessage(encodeMessage('terminalTimeout')) });
  f.leaveLaunchesUnconfirmed(reason);
  const result = await f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest());
  const [panel] = f.project.panels;
  assert.deepEqual(result, { method: 'submit', panelId: panel.id });
  assert.deepEqual(f.errors, [reason]);
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [[7, undefined]]);
  f.runs.reportSession(panel.run.id, 'late');
  await until(() => f.dispatches.buildDispatchRecordViews(f.project.id).some(({ sessionId }) => sessionId));
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [[7, 'late']]);
});

test('a failure to type into an existing panel fails the dispatch and leaves no record', async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  f.runs.inputFailure = new Error('input refused');
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id)), {
    message: 'input refused',
  });
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
});

const refusedSave = encodeMessage('projectStorageFailed', { reason: toNestedMessage('record refused') });

test('a dispatch typed into an existing panel still succeeds when its record cannot be saved, and the error is reported', async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  await f.refuseRecordSaves('record refused');
  const result = await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id));
  assert.deepEqual(result, { method: 'submit', panelId: panel.id });
  assert.equal(
    f.runs.readInput(panel.run.id),
    `${toPastedInput('/implement https://github.com/octo/tools/issues/7')}\r`,
  );
  assert.deepEqual(f.errors, [refusedSave]);
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
});

test('a waiting dispatch whose record cannot be saved on the first session reports the error and stops waiting', async context => {
  const f = await createDispatchesFixture(context);
  await f.refuseRecordSaves('record refused');
  await f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest());
  f.runs.reportSession(f.project.panels[0].run.id, 'first');
  await until(() => f.dispatches.buildDispatchRecordViews(f.project.id).length === 0);
  assert.deepEqual(f.errors, [refusedSave]);
});

test('after the project is rebound, dispatches use the new repository and only its records show', async context => {
  const f = await dispatchToSession(context);
  const firstRepository = f.project.repository;
  f.project.repository = buildFakeRepository('octo/other');
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), []);
  await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(f.panel.id, 8));
  assert.equal(
    f.runs.readInput(f.panel.run.id),
    `${toPastedInput('/implement https://github.com/octo/tools/issues/7')}\r${toPastedInput('/implement https://github.com/octo/other/issues/8')}\r`,
  );
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[8, f.location]]);
  f.project.repository = firstRepository;
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[7, f.location]]);
});

test('without a repository a dispatch is refused before anything is typed, and no records show', async context => {
  const f = await dispatchToSession(context);
  const typed = f.runs.readInput(f.panel.run.id);
  f.project.repository = null;
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildRequest(f.panel.id, 8)), {
    message: encodeMessage('noRepositoryBound'),
  });
  assert.equal(f.runs.readInput(f.panel.run.id), typed);
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), []);
});

test('a dispatch uses the workflow settings current when it is made', async context => {
  const f = await dispatchToSession(context);
  f.setCommandMethod('implement', 'fill');
  const { method } = await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(f.panel.id, 8));
  assert.equal(method, 'fill');
  assert.equal(
    f.runs.readInput(f.panel.run.id),
    `${toPastedInput('/implement https://github.com/octo/tools/issues/7')}\r${toPastedInput('/implement https://github.com/octo/tools/issues/8')}`,
  );
});

test('inverting a dispatch to an existing panel fills after what the input holds without pressing Enter, for that dispatch only', async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  const inverted = await f.dispatches.dispatchIssue(f.project.id, { ...f.buildRequest(panel.id), invertMethod: true });
  const next = await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id, 8));
  assert.deepEqual([inverted.method, next.method], ['fill', 'submit']);
  assert.equal(
    f.runs.readInput(panel.run.id),
    `${filledInstruction}${toPastedInput('/implement https://github.com/octo/tools/issues/8')}\r`,
  );
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [
    [7, 'session'],
    [8, 'session'],
  ]);
});

test("a panel of another project is not found in the dispatching project's panels", async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.otherProject);
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id)), {
    message: encodeMessage('panelMissing'),
  });
  assert.equal(f.runs.readInput(panel.run.id), '');
});

test("a record locates the panel its session is open in, even in another project, and stays its own project's", async context => {
  const f = await dispatchToSession(context);
  f.runs.reportSession(f.panel.run.id, 'cleared');
  const otherPanel = f.openPanel(f.otherProject);
  f.runs.reportSession(otherPanel.run.id, 'session');
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [
    [7, { projectId: f.otherProject.id, panelId: otherPanel.id }],
  ]);
  assert.deepEqual(listLocatedIssues(f.dispatches, f.otherProject.id), []);
});

test('a record locates no panel once its panel switches session, and the panel again when it resumes that session', async context => {
  const f = await dispatchToSession(context);
  f.runs.reportSession(f.panel.run.id, 'cleared');
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[7, null]]);
  f.runs.reportSession(f.panel.run.id, 'session');
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[7, f.location]]);
});

test('dispatches show in the order they were made, waiting or recorded', async context => {
  const f = await createDispatchesFixture(context);
  context.mock.timers.enable({ apis: ['Date'] });
  await f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest());
  context.mock.timers.tick(1);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id, 8));
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [
    [7, undefined],
    [8, 'session'],
  ]);
});

test('a record stays but locates no panel once its panel is removed', async context => {
  const f = await dispatchToSession(context);
  f.removePanel(f.panel.id);
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), [[7, null]]);
});

test('saved records are restored before the projects load, and show once they have', async context => {
  const f = await dispatchToSession(context);
  const saved = f.dispatches.buildDispatchRecordViews(f.project.id);
  const reopened = await f.reopenDispatches();
  assert.deepEqual(reopened.buildDispatchRecordViews(f.project.id), saved);
});

test("discarding a project's dispatches drops its records and pending dispatches and keeps other projects'", async context => {
  const f = await dispatchToSession(context);
  await f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest(8));
  const otherPanel = f.openPanel(f.otherProject);
  f.runs.reportSession(otherPanel.run.id, 'other-session');
  await f.dispatches.dispatchIssue(f.otherProject.id, f.buildRequest(otherPanel.id, 9));
  f.dispatches.discardProjectDispatches(f.project.id);
  assert.deepEqual(listLocatedIssues(f.dispatches, f.project.id), []);
  assert.deepEqual(listLocatedIssues(f.dispatches, f.otherProject.id), [
    [9, { projectId: f.otherProject.id, panelId: otherPanel.id }],
  ]);
});

type DispatchesFixture = Awaited<ReturnType<typeof createDispatchesFixture>>;

const dispatchPanelCases: { name: string; chooseDispatchPanel: (f: DispatchesFixture) => DispatchPanel }[] = [
  {
    name: 'an existing',
    chooseDispatchPanel: f => ({ kind: 'existing', panelId: f.openPanel(f.project).id }),
  },
  { name: 'a new', chooseDispatchPanel: () => ({ kind: 'new', panelType: 'claude' }) },
];

async function dispatchBeforeFirstSession(
  context: test.TestContext,
  chooseDispatchPanel: (f: DispatchesFixture) => DispatchPanel,
) {
  const f = await createDispatchesFixture(context);
  const { panelId } = await f.dispatches.dispatchIssue(f.project.id, {
    ...f.buildRequest(''),
    dispatchPanel: chooseDispatchPanel(f),
  });
  const panel = f.project.panels.find(({ id }) => id === panelId);
  assert.ok(panel, 'the dispatch went to a panel of the project');
  return { ...f, panel };
}

for (const { name, chooseDispatchPanel } of dispatchPanelCases) {
  test(`a dispatch to ${name} panel without a session locates it while it waits, then becomes one record on its first session`, async context => {
    const f = await dispatchBeforeFirstSession(context, chooseDispatchPanel);
    const [{ dispatchedAt, ...waiting }, ...others] = f.dispatches.buildDispatchRecordViews(f.project.id);
    assert.ok(!Number.isNaN(Date.parse(dispatchedAt)));
    assert.deepEqual(waiting, {
      issueNumber: 7,
      panelType: 'claude',
      skill: 'implement',
      sessionId: undefined,
      location: { projectId: f.project.id, panelId: f.panel.id },
    });
    assert.deepEqual(others, []);
    assert.deepEqual(
      (await f.reopenDispatches()).buildDispatchRecordViews(f.project.id),
      [],
      'nothing is saved before the session appears',
    );
    f.runs.reportSession(f.panel.run.id, 'first');
    await until(() => f.dispatches.buildDispatchRecordViews(f.project.id).some(({ sessionId }) => sessionId));
    assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [[7, 'first']]);
    assert.deepEqual(listRecordedSessions(await f.reopenDispatches(), f.project.id), [[7, 'first']]);
  });

  test(`a dispatch waiting on ${name} panel is removed and published when the run ends without a session, leaving no record`, async context => {
    const f = await dispatchBeforeFirstSession(context, chooseDispatchPanel);
    const changeCount = f.countChanges();
    await f.runs.endRun(f.panel.run.id);
    await until(() => f.countChanges() > changeCount);
    assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
    assert.deepEqual((await f.reopenDispatches()).buildDispatchRecordViews(f.project.id), []);
  });
}

test('a session that starts while the dispatch is being typed takes its one record', async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.startSessionOnInput(panel.run.id, 'started-by-input');
  await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id));
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [[7, 'started-by-input']]);
});

test('a dispatch to an existing panel whose run has stopped is refused before anything is typed', async context => {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  panel.run.state = RunState.stopped;
  await assert.rejects(f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id)), {
    message: encodeMessage('dispatchPanelUnavailable'),
  });
  assert.equal(f.runs.readInput(panel.run.id), '');
  assert.deepEqual(f.dispatches.buildDispatchRecordViews(f.project.id), []);
});
