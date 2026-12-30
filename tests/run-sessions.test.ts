import test from 'node:test';
import assert from 'node:assert/strict';
import type { InputAcceptance } from '#shared/model';
import type { Run } from '#shared/run';
import { runSupervisionFixture as fixture } from './support/run-supervision';

test('locating a session finds the panel whose run is on it now, following session switches', async context => {
  const f = await fixture(context);
  const { run } = await f.start(f.project.residentPanels[0]);
  const { run: other } = await f.start(f.project.residentPanels[1]);
  assert.equal(f.supervision.findPanelLocation('first'), undefined, 'no run has reported a session yet');
  const changes = f.changes();
  await f.enter(run.id, 'first');
  assert.ok(f.changes() > changes, 'a session change publishes');
  await f.enter(other.id, 'elsewhere');
  assert.deepEqual(f.supervision.findPanelLocation('first'), { projectId: 'project', panelId: 'one' });
  assert.deepEqual(f.supervision.findPanelLocation('elsewhere'), { projectId: 'project', panelId: 'two' });
  await f.enter(run.id, 'cleared');
  assert.equal(f.supervision.findPanelLocation('first'), undefined, 'the panel moved on to another session');
  assert.deepEqual(f.supervision.findPanelLocation('cleared'), { projectId: 'project', panelId: 'one' });
  await f.enter(run.id, 'first');
  assert.deepEqual(
    f.supervision.findPanelLocation('first'),
    { projectId: 'project', panelId: 'one' },
    'resuming the session finds the panel again',
  );
});

test('a session is not located once its run has ended or its panel is released', async context => {
  const f = await fixture(context);
  const { run: exiting } = await f.start(f.project.residentPanels[0]);
  const { run: released } = await f.start(f.project.residentPanels[1]);
  await f.enter(exiting.id, 'exiting');
  await f.enter(released.id, 'released');
  f.terminal.emitEvent({ kind: 'exit', runId: exiting.id });
  assert.equal(f.supervision.findPanelLocation('exiting'), undefined);
  f.supervision.discardPanelRuns([released.panelId]);
  assert.equal(f.supervision.findPanelLocation('released'), undefined);
});

test("everyone waiting for a run's first session gets the first one it reports", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const firstSessionsPromise = Promise.all([
    f.supervision.waitForFirstSession(run.id),
    f.supervision.waitForFirstSession(run.id),
  ]);
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  await f.enter(run.id, 'first');
  await f.enter(run.id, 'second');
  assert.deepEqual(await firstSessionsPromise, ['first', 'first'], 'a fact without a session does not end the wait');
});

test('waiting for the first session of a run already on a session gets that session', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  await f.enter(run.id, 'current');
  assert.equal(await f.supervision.waitForFirstSession(run.id), 'current');
});

type SupervisionFixture = Awaited<ReturnType<typeof fixture>>;

const runEndings: { name: string; endRun: (f: SupervisionFixture, run: Run) => unknown }[] = [
  { name: 'the run exits', endRun: (f, run) => f.terminal.emitEvent({ kind: 'exit', runId: run.id }) },
  { name: 'its panel is stopped', endRun: (f, run) => f.supervision.stopPanel(run.panelId) },
  { name: 'its panel is released', endRun: (f, run) => f.supervision.discardPanelRuns([run.panelId]) },
  { name: 'the terminal host fails', endRun: f => f.terminal.crash('host gone') },
  { name: 'supervision shuts down', endRun: f => f.supervision.shutdown() },
];

for (const { name, endRun } of runEndings)
  test(`waiting for a first session ends without one when ${name}, and a later wait ends at once`, async context => {
    const f = await fixture(context);
    const { run } = await f.start();
    const firstSessionPromise = f.supervision.waitForFirstSession(run.id);
    await endRun(f, run);
    assert.equal(await firstSessionPromise, undefined);
    assert.equal(await f.supervision.waitForFirstSession(run.id), undefined);
  });

test('waiting for the first session of an unconfirmed run ends without one when another run replaces it', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const firstSessionPromise = f.supervision.waitForFirstSession(unconfirmed.id);
  f.terminal.answer = 'running';
  const { run: replacement } = await f.start();
  await f.enter(replacement.id, 'replacement');
  assert.equal(await firstSessionPromise, undefined);
});

test('a run that failed to launch or is unknown has no first session to wait for', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start();
  assert.equal(await f.supervision.waitForFirstSession(failed.id), undefined);
  assert.equal(await f.supervision.waitForFirstSession('unknown'), undefined);
});

const requireCompletionPromise = (acceptance: InputAcceptance) => {
  assert.ok(acceptance.kind === 'accepted', 'the run can still report ready');
  return acceptance.completionPromise;
};

test("input held for a run's first ready report is sent on it, once, and directly when the run has reported ready before", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const heldInputPromise = requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(run.id, 'held'));
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  assert.deepEqual(f.terminal.inputsOf(run.id), [], 'a busy report is not ready');
  await f.enter(run.id, 'session');
  await heldInputPromise;
  await f.enter(run.id, 'session');
  assert.deepEqual(f.terminal.inputsOf(run.id), ['held']);
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  await requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(run.id, 'busy since'));
  assert.deepEqual(f.terminal.inputsOf(run.id), ['held', 'busy since']);
});

for (const { name, endRun } of runEndings)
  test(`input held for a first ready report is never sent when ${name}, and further input is refused`, async context => {
    const f = await fixture(context);
    const { run } = await f.start();
    const heldInputPromise = requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(run.id, 'held'));
    await endRun(f, run);
    await heldInputPromise;
    assert.deepEqual(f.supervision.sendInputOnFirstReadyReport(run.id, 'late'), { kind: 'refused' });
    assert.deepEqual(f.terminal.inputsOf(run.id), []);
  });

test('input held for a first ready report is never sent once another run takes over the panel', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const heldInputPromise = requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(unconfirmed.id, 'held'));
  f.terminal.answer = 'running';
  const { run: next } = await f.start();
  await heldInputPromise;
  await f.enter(next.id, 'next');
  assert.deepEqual(f.terminal.inputs, []);
});

test('input for the first ready report is refused for a run that failed to launch, is unknown or has no status reporter', async context => {
  const f = await fixture(context);
  const { run: terminalRun } = await f.start({ id: 'one', type: 'terminal' });
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start(f.project.residentPanels[1]);
  for (const runId of [terminalRun.id, failed.id, 'unknown'])
    assert.deepEqual(f.supervision.sendInputOnFirstReadyReport(runId, 'text'), { kind: 'refused' });
  assert.deepEqual(f.terminal.inputs, []);
});

test('a failure to send held input reaches whoever holds it', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const heldInputPromise = requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(run.id, 'held'));
  f.terminal.inputFailure = new Error('input refused');
  const rejectionPromise = assert.rejects(heldInputPromise, { message: 'input refused' });
  await f.enter(run.id, 'session');
  await rejectionPromise;
});
