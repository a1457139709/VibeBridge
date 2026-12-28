import test from 'node:test';
import assert from 'node:assert/strict';
import type { RunSupervision } from '../app/main/runs/run-supervision';
import type { Run } from '#shared/model';
import { runSupervisionFixture as fixture } from './support/run-supervision';

type SupervisionFixture = Awaited<ReturnType<typeof fixture>>;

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

test("a pending dispatch is handed the run's first session ID, once", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const handed: string[] = [];
  assert.equal(
    f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session)),
    true,
  );
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  assert.deepEqual(handed, [], 'a fact without a session hands nothing over');
  await f.enter(run.id, 'first');
  await f.enter(run.id, 'second');
  assert.deepEqual(handed, ['first']);
});

test("every pending dispatch held before the run's first session is handed that session", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const handed: string[] = [];
  f.supervision.registerFirstSessionCallback(run.id, session => handed.push(`one:${session}`));
  f.supervision.registerFirstSessionCallback(run.id, session => handed.push(`two:${session}`));
  await f.enter(run.id, 'first');
  assert.deepEqual(handed, ['one:first', 'two:first']);
});

test('shutdown drops pending dispatches', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const handed: string[] = [];
  f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session));
  await f.supervision.shutdown();
  assert.equal(
    f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session)),
    false,
  );
  assert.deepEqual(handed, []);
});

test('a pending dispatch on a run already on a session is handed that session at once', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  await f.enter(run.id, 'current');
  const handed: string[] = [];
  assert.equal(
    f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session)),
    true,
  );
  assert.deepEqual(handed, ['current']);
});

test('a pending dispatch is dropped when its run ends before reporting a session', async context => {
  const f = await fixture(context);
  const handed: string[] = [];
  const hold = (runId: string) => f.supervision.registerFirstSessionCallback(runId, session => handed.push(session));
  const { run: exiting } = await f.start(f.project.residentPanels[0]);
  assert.equal(hold(exiting.id), true);
  f.terminal.emitEvent({ kind: 'exit', runId: exiting.id });
  assert.equal(
    await f.report(exiting.id, { hook_event_name: 'SessionStart', source: 'startup', session_id: 'late' }),
    403,
  );
  const { run: stopped } = await f.start(f.project.residentPanels[0]);
  assert.equal(hold(stopped.id), true);
  await f.supervision.stopPanel(stopped.panelId);
  const { run: next } = await f.start(f.project.residentPanels[0]);
  await f.enter(next.id, 'next');
  const { run: released } = await f.start(f.project.residentPanels[1]);
  assert.equal(hold(released.id), true);
  f.supervision.discardPanelRuns([released.panelId]);
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start(f.project.residentPanels[0]);
  assert.equal(hold(failed.id), false, 'a run that failed to launch can never report a session');
  assert.equal(hold('unknown'), false);
  assert.deepEqual(handed, []);
});

test('a terminal host failure drops pending dispatches', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const handed: string[] = [];
  f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session));
  f.terminal.crash('host gone');
  assert.equal(
    f.supervision.registerFirstSessionCallback(run.id, session => handed.push(session)),
    false,
  );
  assert.deepEqual(handed, []);
});

const requireReadyWait = (result: ReturnType<RunSupervision['sendInputOnFirstReady']>) => {
  assert.ok(result.kind === 'accepted', 'the run can still report ready');
  return result.completionPromise;
};

test("input held for a run's first ready report is sent on it, once, and directly when the run has reported ready before", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const held = requireReadyWait(f.supervision.sendInputOnFirstReady(run.id, 'held'));
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  assert.deepEqual(f.terminal.inputsOf(run.id), [], 'a busy report is not ready');
  await f.enter(run.id, 'session');
  await held;
  await f.enter(run.id, 'session');
  assert.deepEqual(f.terminal.inputsOf(run.id), ['held']);
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  await requireReadyWait(f.supervision.sendInputOnFirstReady(run.id, 'busy since'));
  assert.deepEqual(f.terminal.inputsOf(run.id), ['held', 'busy since']);
});

for (const { ending, endRun } of [
  {
    ending: 'its run exits',
    endRun: async (f: SupervisionFixture, run: Run) => f.terminal.emitEvent({ kind: 'exit', runId: run.id }),
  },
  { ending: 'its panel is stopped', endRun: (f: SupervisionFixture, run: Run) => f.supervision.stopPanel(run.panelId) },
  {
    ending: 'its panel is discarded',
    endRun: async (f: SupervisionFixture, run: Run) => f.supervision.discardPanelRuns([run.panelId]),
  },
  { ending: 'the terminal host fails', endRun: async (f: SupervisionFixture) => f.terminal.crash('host gone') },
  { ending: 'supervision shuts down', endRun: (f: SupervisionFixture) => f.supervision.shutdown() },
])
  test(`input held for a first ready report is never sent once ${ending}, and further input is refused`, async context => {
    const f = await fixture(context);
    const { run } = await f.start();
    const held = requireReadyWait(f.supervision.sendInputOnFirstReady(run.id, 'held'));
    await endRun(f, run);
    await held;
    assert.deepEqual(f.supervision.sendInputOnFirstReady(run.id, 'late'), { kind: 'refused' });
    assert.deepEqual(f.terminal.inputsOf(run.id), []);
  });

test('input held for a first ready report is never sent once another run takes over the panel', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const held = requireReadyWait(f.supervision.sendInputOnFirstReady(unconfirmed.id, 'held'));
  f.terminal.answer = 'running';
  const { run: next } = await f.start();
  await held;
  await f.enter(next.id, 'next');
  assert.deepEqual(f.terminal.inputs, []);
});

test('input for the first ready report is refused for a run that failed to launch, is unknown or has no status reporter', async context => {
  const f = await fixture(context);
  const { run: terminalRun } = await f.start({ id: 'one', type: 'terminal' });
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start(f.project.residentPanels[1]);
  for (const runId of [terminalRun.id, failed.id, 'unknown'])
    assert.deepEqual(f.supervision.sendInputOnFirstReady(runId, 'text'), { kind: 'refused' });
  assert.deepEqual(f.terminal.inputs, []);
});

test('a failure to send held input reaches whoever holds it', async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const held = requireReadyWait(f.supervision.sendInputOnFirstReady(run.id, 'held'));
  f.terminal.inputFailure = new Error('input refused');
  const rejection = assert.rejects(held, { message: 'input refused' });
  await f.enter(run.id, 'session');
  await rejection;
});

test('a pending dispatch tells its holder when it is dropped', async context => {
  const f = await fixture(context);
  const events: string[] = [];
  const { run: exiting } = await f.start(f.project.residentPanels[0]);
  f.supervision.registerFirstSessionCallback(
    exiting.id,
    session => events.push(`handed:${session}`),
    () => events.push('exited'),
  );
  f.terminal.emitEvent({ kind: 'exit', runId: exiting.id });
  const { run: released } = await f.start(f.project.residentPanels[1]);
  f.supervision.registerFirstSessionCallback(
    released.id,
    session => events.push(`handed:${session}`),
    () => events.push('released'),
  );
  f.supervision.discardPanelRuns([released.panelId]);
  const { run: handed } = await f.start(f.project.residentPanels[0]);
  f.supervision.registerFirstSessionCallback(
    handed.id,
    session => events.push(`handed:${session}`),
    () => events.push('dropped after hand-over'),
  );
  await f.enter(handed.id, 'first');
  f.terminal.emitEvent({ kind: 'exit', runId: handed.id });
  assert.deepEqual(events, ['exited', 'released', 'handed:first']);
});
