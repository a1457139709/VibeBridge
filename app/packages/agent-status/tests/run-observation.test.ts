import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import { testDirectory } from '#test-support/directory';
import { ProcessingStatus } from '../index';

test('after the reporter shuts down, silence keeps the run in Error and publishes nothing', async t => {
  const directory = await testDirectory(t, 'run-observation');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let changes = 0;
  const processing = new ProcessingStatus(() => {
    changes++;
  }, directory);
  try {
    const { extraEnvironment } = await processing.observeRunAndPrepareLaunch('silent', {
      panelType: 'pi',
      command: { command: 'pi', args: [] },
      directory,
    });
    const statusContext = extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT;
    assert.ok(statusContext);
    const context = JSON.parse(statusContext);
    const report = (payload: Record<string, unknown>) =>
      new Promise<number | undefined>((resolve, reject) => {
        const body = JSON.stringify({ runId: context.runId, agent: context.agent, token: context.token, payload });
        request(context.url, { method: 'POST', headers: { 'content-type': 'application/json' } }, response => {
          response.resume();
          resolve(response.statusCode);
        })
          .once('error', reject)
          .end(body);
      });
    assert.equal(await report({ type: 'agent_start', isIdle: false, hasPendingMessages: false }), 204);
    assert.equal(processing.findProcessingState('silent'), 'busy');
    assert.equal(await report({ type: 'session_shutdown' }), 204);
    assert.equal(processing.findProcessingState('silent'), 'error');
    const published = changes;
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    assert.equal(processing.findProcessingState('silent'), 'error', 'silence does not restore Busy');
    assert.equal(changes, published, 'nothing is published without a report');
  } finally {
    await processing.close();
  }
});

test('a panel type without a status reporter launches unchanged and has no processing state', async t => {
  const directory = await testDirectory(t, 'run-observation');
  const processing = new ProcessingStatus(() => {}, directory);
  t.after(() => processing.close());
  const command = { command: 'zsh', args: ['--login'] };
  assert.deepEqual(
    await processing.observeRunAndPrepareLaunch('unreported', { panelType: 'terminal', command, directory }),
    {
      command,
      extraEnvironment: {},
    },
  );
  assert.equal(processing.findProcessingState('unreported'), undefined);
  assert.equal(await processing.waitForFirstSession('unreported'), undefined);
  assert.equal(processing.waitForFirstReadyReport('unreported'), undefined);

  const { extraEnvironment } = await processing.observeRunAndPrepareLaunch('reported', {
    panelType: 'pi',
    command: { command: 'pi', args: [] },
    directory,
  });
  const statusContext = extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT;
  assert.ok(statusContext);
  const context = JSON.parse(statusContext);
  const firstReadyReportPromise = processing.waitForFirstReadyReport('reported');
  const report = async (payload: Record<string, unknown>) => {
    const response = await fetch(context.url, { method: 'POST', body: JSON.stringify({ ...context, payload }) });
    await response.text();
    return response.status;
  };
  assert.equal(await report({ type: 'agent_start' }), 204);
  assert.equal(processing.findProcessingState('reported'), 'busy');
  assert.equal(await report({ observation: 'lost' }), 204);
  assert.equal(processing.findProcessingState('reported'), 'error');
  processing.stopObservingRun('reported');
  assert.equal(await firstReadyReportPromise, false);
});

test('a run whose status reporter could not be prepared has no first session or ready report to wait for', async t => {
  const directory = await testDirectory(t, 'run-observation');
  const processing = new ProcessingStatus(() => {}, join(directory, 'missing'));
  t.after(() => processing.close());
  const command = { command: 'copilot', args: [] };
  assert.deepEqual(
    await processing.observeRunAndPrepareLaunch('unprepared', { panelType: 'copilot', command, directory }),
    { command, extraEnvironment: {} },
  );
  assert.equal(processing.waitForFirstReadyReport('unprepared'), undefined);
  assert.equal(await processing.waitForFirstSession('unprepared'), undefined);
});

test('waits for a first session or ready report end without one once the run no longer accepts reports', async t => {
  const directory = await testDirectory(t, 'run-observation');
  const processing = new ProcessingStatus(() => {}, directory);
  t.after(() => processing.close());
  await processing.observeRunAndPrepareLaunch('stopping', {
    panelType: 'pi',
    command: { command: 'pi', args: [] },
    directory,
  });
  const firstSessionPromise = processing.waitForFirstSession('stopping');
  const firstReadyReportPromise = processing.waitForFirstReadyReport('stopping');
  processing.stopAcceptingReports('stopping');
  assert.equal(await firstSessionPromise, undefined);
  assert.equal(await firstReadyReportPromise, false);
  assert.equal(await processing.waitForFirstSession('stopping'), undefined);
});
