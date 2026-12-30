import test from 'node:test';
import assert from 'node:assert/strict';
import type { InputAcceptance } from '#shared/model';
import type { Run } from '#shared/run';
import { runSupervisionFixture as fixture } from './support/run-supervision';

test('looking up a session finds the run that is on it now, following session switches', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const { run: other } = await f.start();
  assert.equal(f.supervision.findRunOnSession('first'), undefined, 'no run has reported a session yet');
  const changes = f.changes();
  await f.enter(run.id, 'first');
  assert.ok(f.changes() > changes, 'a session change publishes');
  await f.enter(other.id, 'elsewhere');
  assert.equal(f.supervision.findRunOnSession('first')?.id, run.id);
  assert.equal(f.supervision.findRunOnSession('elsewhere')?.id, other.id);
  await f.enter(run.id, 'cleared');
  assert.equal(f.supervision.findRunOnSession('first'), undefined, 'the run moved on to another session');
  assert.equal(f.supervision.findRunOnSession('cleared')?.id, run.id);
  await f.enter(run.id, 'first');
  assert.equal(f.supervision.findRunOnSession('first')?.id, run.id, 'resuming the session finds the run again');
});

test('no run is found on a session once the run has ended or is discarded', async context => {
  const f = await fixture(context);
  const { run: exiting } = await f.start();
  const { run: discarded } = await f.start();
  await f.enter(exiting.id, 'exiting');
  await f.enter(discarded.id, 'discarded');
  f.terminal.emitEvent({ kind: 'exit', runId: exiting.id });
  assert.equal(f.supervision.findRunOnSession('exiting'), undefined);
  f.supervision.discardRuns([discarded.id]);
  assert.equal(f.supervision.findRunOnSession('discarded'), undefined);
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
  { name: 'it is stopped', endRun: (f, run) => f.supervision.stopRun(run.id) },
  { name: 'it is discarded', endRun: (f, run) => f.supervision.discardRuns([run.id]) },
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

test('waiting for the first session of an unconfirmed run ends without one when it is discarded', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const firstSessionPromise = f.supervision.waitForFirstSession(unconfirmed.id);
  f.terminal.answer = 'running';
  const { run: other } = await f.start();
  f.supervision.discardRuns([unconfirmed.id]);
  await f.enter(other.id, 'other');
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

test('input held for a first ready report is never sent once its unconfirmed run is discarded, whatever another run reports', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const heldInputPromise = requireCompletionPromise(f.supervision.sendInputOnFirstReadyReport(unconfirmed.id, 'held'));
  f.terminal.answer = 'running';
  const { run: other } = await f.start();
  f.supervision.discardRuns([unconfirmed.id]);
  await heldInputPromise;
  await f.enter(other.id, 'other');
  assert.deepEqual(f.terminal.inputs, []);
});

test('input for the first ready report is refused for a run that failed to launch, is unknown or has no status reporter', async context => {
  const f = await fixture(context);
  const { run: terminalRun } = await f.start('terminal');
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start();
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
