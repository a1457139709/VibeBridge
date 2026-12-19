import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { statusAdapters } from '../../agent-status/main';
import { PanelType } from '../../panel-types/contract';
import { runSupervisionFixture as fixture, type Panel } from './support/run-supervision';

test('after the reporter shuts down, silence and liveness keep the run in Error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = await fixture(t);
  const panel: Panel = { id: 'one', type: PanelType.pi };
  const { run } = await f.start(panel, { command: 'pi', args: [] });
  const statusContext = f.terminal.starts.find(start => start.id === run.id)?.extraEnvironment
    .VIBEBRIDGE_STATUS_CONTEXT;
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
  const status = () => f.supervision.toPanelView(panel).status;
  assert.equal(await report({ type: 'agent_start', isIdle: false, hasPendingMessages: false }), 204);
  assert.equal(status(), 'busy');
  assert.equal(await report({ type: 'session_shutdown' }), 204);
  assert.equal(status(), 'error');
  const published = f.changes();
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.equal(status(), 'error', 'silence does not restore Busy');
  assert.equal(f.changes(), published, 'nothing is published without a report');
  f.terminal.emitEvent({ kind: 'started', run });
  assert.equal(status(), 'error', 'a running lifecycle fact does not restore Busy');
});

test('a panel type without a status reporter launches unchanged and has no processing state', async t => {
  const f = await fixture(t, { pi: statusAdapters.pi });
  const unreportedPanel: Panel = { id: 'one', type: PanelType.claude };
  const command = { command: 'claude', args: ['--resume'] };
  const { run: unreported } = await f.start(unreportedPanel, command);
  const start = f.terminal.starts.find(item => item.id === unreported.id);
  assert.deepEqual(start && { command: start.command, extraEnvironment: start.extraEnvironment }, {
    command,
    extraEnvironment: {},
  });
  assert.equal(f.supervision.toPanelView(unreportedPanel).status, undefined);
  assert.equal(
    f.supervision.registerFirstSessionCallback(unreported.id, () => {}),
    false,
  );
  assert.equal(
    f.supervision.registerFirstReadyCallback(unreported.id, () => {}),
    false,
  );

  const reportedPanel: Panel = { id: 'two', type: PanelType.pi };
  const { run: reported } = await f.start(reportedPanel, { command: 'pi', args: [] });
  assert.equal(
    f.supervision.registerFirstReadyCallback(reported.id, () => {}),
    true,
  );
  assert.equal(await f.report(reported.id, { type: 'agent_start' }), 204);
  assert.equal(f.supervision.toPanelView(reportedPanel).status, 'busy');
  assert.equal(await f.report(reported.id, { observation: 'lost' }), 204);
  assert.equal(f.supervision.toPanelView(reportedPanel).status, 'error');
});

test('a Copilot launch whose plugin cannot be written starts with the original command and shows Error', async t => {
  const f = await fixture(t, statusAdapters, 'missing');
  const panel: Panel = { id: 'one', type: PanelType.copilot };
  const command = { command: 'copilot', args: ['--model', 'user-model'] };
  const { run } = await f.start(panel, command);
  const start = f.terminal.starts.find(item => item.id === run.id);
  assert.deepEqual(start && { command: start.command, extraEnvironment: start.extraEnvironment }, {
    command,
    extraEnvironment: {},
  });
  assert.equal(f.supervision.toPanelView(panel).status, 'error');
});

test('an Antigravity launch hands its hooks the reporting context and shows Error until a hook reports', async t => {
  const f = await fixture(t);
  const panel: Panel = { id: 'one', type: PanelType.antigravity };
  const command = { command: 'agy', args: ['--model', 'user-model'] };
  const { run } = await f.start(panel, command);
  const start = f.terminal.starts.find(item => item.id === run.id);
  assert.ok(start);
  assert.deepEqual(start.command, command);
  assert.deepEqual(Object.keys(start.extraEnvironment), ['VIBEBRIDGE_STATUS_CONTEXT']);
  const context = JSON.parse(start.extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT);
  assert.equal(context.agent, 'antigravity');
  assert.equal(context.runId, run.id);
  assert.equal(f.supervision.toPanelView(panel).status, 'error');
});
