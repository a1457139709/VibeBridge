import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { Run } from '../../../shared/model';
import { testDirectory } from '../../../../tests/support/directory';
import { ProcessingStatus } from '../processing-status';

test('after the reporter shuts down, silence and liveness keep the run in Error', async t => {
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
    const run: Run = { id: 'silent', projectId: 'project', panelId: 'panel', state: 'running' };
    processing.trackRunState(run);
    assert.equal(await report({ type: 'agent_start', isIdle: false, hasPendingMessages: false }), 204);
    assert.equal(processing.findProcessingState(run, 'pi'), 'busy');
    assert.equal(await report({ type: 'session_shutdown' }), 204);
    assert.equal(processing.findProcessingState(run, 'pi'), 'error');
    const published = changes;
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    assert.equal(processing.findProcessingState(run, 'pi'), 'error', 'silence does not restore Busy');
    processing.trackRunState(run);
    assert.equal(processing.findProcessingState(run, 'pi'), 'error', 'a running lifecycle fact does not restore Busy');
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
  const unreported: Run = { id: 'unreported', projectId: 'project', panelId: 'one', state: 'running' };
  processing.trackRunState(unreported);
  assert.equal(processing.findProcessingState(unreported, 'terminal'), undefined);
  assert.equal(
    processing.registerFirstSessionCallback(unreported.id, () => {}),
    false,
  );
  assert.equal(
    processing.registerFirstReadyCallback(unreported.id, () => {}),
    false,
  );

  const { extraEnvironment } = await processing.observeRunAndPrepareLaunch('reported', {
    panelType: 'pi',
    command: { command: 'pi', args: [] },
    directory,
  });
  const statusContext = extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT;
  assert.ok(statusContext);
  const context = JSON.parse(statusContext);
  const reported: Run = { id: 'reported', projectId: 'project', panelId: 'two', state: 'running' };
  processing.trackRunState(reported);
  assert.equal(
    processing.registerFirstReadyCallback(reported.id, () => {}),
    true,
  );
  const report = async (payload: Record<string, unknown>) => {
    const response = await fetch(context.url, { method: 'POST', body: JSON.stringify({ ...context, payload }) });
    await response.text();
    return response.status;
  };
  assert.equal(await report({ type: 'agent_start' }), 204);
  assert.equal(processing.findProcessingState(reported, 'pi'), 'busy');
  assert.equal(await report({ observation: 'lost' }), 204);
  assert.equal(processing.findProcessingState(reported, 'pi'), 'error');
});
