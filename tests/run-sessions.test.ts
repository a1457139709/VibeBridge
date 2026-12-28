import test from 'node:test';
import assert from 'node:assert/strict';
import type { Run } from '#shared/model';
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
  const firstSessions = Promise.all([
    f.supervision.waitForFirstSession(run.id),
    f.supervision.waitForFirstSession(run.id),
  ]);
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  await f.enter(run.id, 'first');
  await f.enter(run.id, 'second');
  assert.deepEqual(await firstSessions, ['first', 'first'], 'a fact without a session does not end the wait');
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
    const firstSession = f.supervision.waitForFirstSession(run.id);
    await endRun(f, run);
    assert.equal(await firstSession, undefined);
    assert.equal(await f.supervision.waitForFirstSession(run.id), undefined);
  });

test('waiting for the first session of an unconfirmed run ends without one when another run replaces it', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'none';
  const { run: unconfirmed } = await f.start();
  const firstSession = f.supervision.waitForFirstSession(unconfirmed.id);
  f.terminal.answer = 'running';
  const { run: replacement } = await f.start();
  await f.enter(replacement.id, 'replacement');
  assert.equal(await firstSession, undefined);
});

test('a run that failed to launch or is unknown has no first session to wait for', async context => {
  const f = await fixture(context);
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start();
  assert.equal(await f.supervision.waitForFirstSession(failed.id), undefined);
  assert.equal(await f.supervision.waitForFirstSession('unknown'), undefined);
});

test("what waits for a run's first ready report runs on it, once, or at once when the run has reported ready before", async context => {
  const f = await fixture(context);
  const { run } = await f.start();
  const readied: string[] = [];
  assert.equal(
    f.supervision.registerFirstReadyCallback(run.id, () => {
      readied.push('first');
    }),
    true,
  );
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  assert.equal(readied.length, 0, 'a busy report is not ready');
  await f.enter(run.id, 'session');
  await f.enter(run.id, 'session');
  assert.deepEqual(readied, ['first']);
  assert.equal(
    f.supervision.registerFirstReadyCallback(run.id, () => {
      readied.push('now');
    }),
    true,
  );
  await f.report(run.id, { hook_event_name: 'UserPromptSubmit' });
  assert.equal(
    f.supervision.registerFirstReadyCallback(run.id, () => {
      readied.push('busy since');
    }),
    true,
  );
  assert.deepEqual(readied, ['first', 'now', 'busy since']);
});

test("waiting for a run's first ready report is dropped when the run ends first, and refused for a run that cannot report", async context => {
  const f = await fixture(context);
  const readied: string[] = [];
  const { run } = await f.start();
  assert.equal(
    f.supervision.registerFirstReadyCallback(run.id, () => readied.push('ended')),
    true,
  );
  f.terminal.emitEvent({ kind: 'exit', runId: run.id });
  assert.equal(
    f.supervision.registerFirstReadyCallback(run.id, () => readied.push('late')),
    false,
  );
  f.terminal.answer = 'failed';
  const { run: failed } = await f.start();
  assert.equal(
    f.supervision.registerFirstReadyCallback(failed.id, () => readied.push('failed')),
    false,
  );
  assert.deepEqual(readied, []);
});
