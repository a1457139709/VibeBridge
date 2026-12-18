import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { ProcessingStatus } from '../app/main/runs/processing-status';
import { statusAdapters } from '../app/main/agent-status/status-adapters';
import { Workbench } from '../app/main/workbench';
import type { Run, WorkbenchEvent } from '../app/shared/model';
import { buildPanelTypeRecord, type PanelType } from '../app/shared/panel-types';
import type { ProcessingState } from '../app/shared/processing-status';
import { testDirectory } from './support/directory';
import { panelViews, runsOf, showing, statusOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { firstCapture } from './support/expected';
import { panelCounts } from './support/panel-counts';
import { createFakeTerminals } from './support/fake-terminal';

async function until(check: () => boolean) {
  const deadline = Date.now() + 7000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for status CLI');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function fixture() {
  const directory = await mkdtemp(resolve('work/processing-status-'));
  const workbench = await Workbench.open(directory);
  const events: WorkbenchEvent[] = [];
  workbench.subscribe(event => {
    events.push(event);
    if (event.kind === 'output') workbench.runs.acknowledgeOutput(event.runId, event.data.length);
  });
  const command = { command: testNode, args: [resolve('tests/fixtures/status-cli.cjs')] };
  await workbench.saveSettings({ launchCommands: buildPanelTypeRecord(() => command) });
  const output = (runId: string) =>
    events.flatMap(event => (event.kind === 'output' && event.runId === runId ? [event.data] : [])).join('');
  let next = 0;
  return {
    directory,
    workbench,
    events,
    output,
    async create(panelType: PanelType = 'codex', total = 1, path = directory) {
      const result = await workbench.createProject({
        name: 'Processing status',
        directory: path,
        total,
        counts: panelCounts({ [panelType]: total }),
      });
      for (const launch of result.launches) await until(() => output(launch.run.id).includes('STATUS-CLI-READY'));
      return result;
    },
    async send(runId: string, message: Record<string, unknown>) {
      const id = String(++next);
      await workbench.runs.sendInput(runId, JSON.stringify({ ...message, id }) + '\n');
      await until(() => output(runId).includes(`ACK:${id}\r\n`));
    },
    close: async () => {
      await workbench.quit();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('official reports drive Ready, Busy and Done while terminal activity preserves the result', async () => {
  const f = await fixture();
  try {
    const {
      project,
      launches: [{ run }],
    } = await f.create();
    const state = () => statusOf(f.workbench.buildSnapshot(), run.id);
    await f.send(run.id, { payload: { hook_event_name: 'SessionStart', source: 'startup' } });
    assert.equal(state(), 'ready');
    await f.send(run.id, { payload: { hook_event_name: 'UserPromptSubmit' } });
    assert.equal(state(), 'busy');
    await f.send(run.id, { payload: { hook_event_name: 'Stop' } });
    assert.equal(state(), 'done');
    await f.send(run.id, { output: 'Busy? Error?\u001b]2;Working\u0007' });
    assert.equal(state(), 'done');
    await f.workbench.activateProject(project.id);
    assert.equal(state(), 'done');
    assert.deepEqual(showing(f.workbench.buildSnapshot(), project.id, 'done'), [[run.panelId, run.id]]);
    const snapshots = f.events.flatMap(event => (event.kind === 'snapshot' ? [event.snapshot] : []));
    assert.ok(
      snapshots.some(snapshot =>
        snapshot.projects
          .find(item => item.id === project.id)
          ?.residentPanels.every(panel => !panel.run && !panel.status),
      ),
      'the project is published before its run starts, without a processing state',
    );
  } finally {
    await f.close();
  }
});

test('only the launch credentials associate a report, and rejected reports publish nothing', async () => {
  const f = await fixture();
  try {
    const {
      launches: [{ run: first }, { run: second }],
    } = await f.create('codex', 2);
    const state = (id: string) => statusOf(f.workbench.buildSnapshot(), id);
    await f.send(first.id, { payload: { hook_event_name: 'Stop' } });
    await f.send(second.id, { payload: { hook_event_name: 'UserPromptSubmit' } });
    assert.equal(state(first.id), 'done');
    assert.equal(state(second.id), 'busy');
    const before = f.events.filter(event => event.kind === 'snapshot').length;
    for (const overrides of [{ runId: second.id }, { token: 'wrong' }, { agent: 'pi' }, { payload: [] }]) {
      await f.send(first.id, { payload: { hook_event_name: 'unclassified' }, overrides });
    }
    await f.send(first.id, { payload: { observation: 'restored' } });
    assert.equal(state(first.id), 'done');
    assert.equal(state(second.id), 'busy');
    assert.equal(
      f.events.filter(event => event.kind === 'snapshot').length,
      before,
      'rejected reports publish no false transition',
    );
    await f.send(first.id, { payload: { hook_event_name: 'unclassified' } });
    assert.equal(state(first.id), 'error', 'a current, valid but unmapped event is Error');
  } finally {
    await f.close();
  }
});

test('a launch configuration that cannot be safely extended starts the original command, observed as Error', async () => {
  const f = await fixture();
  try {
    const command = {
      command: testNode,
      args: [resolve('tests/fixtures/status-cli.cjs'), '-c', 'hooks=1'],
    };
    await f.workbench.saveSettings({
      launchCommands: { ...f.workbench.buildSnapshot().settings.launchCommands, codex: command },
    });
    const {
      launches: [{ run }],
    } = await f.create();
    await f.send(run.id, {
      context: true,
      payload: { hook_event_name: 'UserPromptSubmit' },
      output: 'still interactive',
    });
    assert.ok(f.output(run.id).includes('CONTEXT:{}'), 'no reporting credentials are issued');
    assert.ok(f.output(run.id).includes('still interactive'));
    assert.equal(statusOf(f.workbench.buildSnapshot(), run.id), 'error');
  } finally {
    await f.close();
  }
});

test('a Workbench started inside another Workbench terminal passes on none of its reporting credentials', async () => {
  const inherited = process.env.VIBEBRIDGE_STATUS_CONTEXT;
  process.env.VIBEBRIDGE_STATUS_CONTEXT = JSON.stringify({
    url: 'http://127.0.0.1:9/outer',
    runId: 'outer',
    agent: 'codex',
    token: 'outer',
  });
  const f = await fixture();
  try {
    const command = {
      command: testNode,
      args: [resolve('tests/fixtures/status-cli.cjs'), '-c', 'hooks=1'],
    };
    await f.workbench.saveSettings({
      launchCommands: { ...f.workbench.buildSnapshot().settings.launchCommands, codex: command },
    });
    const {
      launches: [{ run }],
    } = await f.create();
    await f.send(run.id, { context: true, output: 'context shown' });
    assert.ok(f.output(run.id).includes('CONTEXT:{}'));
  } finally {
    await f.close();
    if (inherited === undefined) delete process.env.VIBEBRIDGE_STATUS_CONTEXT;
    else process.env.VIBEBRIDGE_STATUS_CONTEXT = inherited;
  }
});

test('observation loss leaves a usable terminal and recovery requires fresh reliable facts', async () => {
  const f = await fixture();
  try {
    const {
      launches: [{ run }],
    } = await f.create('pi');
    const state = () => statusOf(f.workbench.buildSnapshot(), run.id);
    assert.equal(state(), 'error', 'running without an initial observation cannot establish a processing state');
    await f.send(run.id, { payload: { type: 'agent_start' } });
    await f.send(run.id, { payload: { type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } } });
    await f.send(run.id, { payload: { observation: 'lost' } });
    assert.equal(state(), 'error');
    await f.send(run.id, { output: 'terminal still accepts input' });
    assert.ok(f.output(run.id).includes('terminal still accepts input'));
    assert.equal(state(), 'error');
    await f.send(run.id, { payload: { type: 'agent_settled' } });
    assert.equal(state(), 'error', 'recovery does not reuse an outcome from before observation was lost');
    await f.send(run.id, { payload: { type: 'agent_start' } });
    assert.equal(state(), 'busy');
    await f.send(run.id, { payload: { type: 'session_shutdown' } });
    assert.equal(state(), 'error');
    await f.send(run.id, { output: 'Ready Busy Done' });
    assert.equal(state(), 'error', 'output does not restore a previous status');
  } finally {
    await f.close();
  }
});

test('after the reporter shuts down, silence and liveness keep the run in Error', async t => {
  const directory = await testDirectory(t, 'processing-status');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let changes = 0;
  const processing = new ProcessingStatus(
    () => {
      changes++;
    },
    directory,
    statusAdapters,
  );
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
  const directory = await testDirectory(t, 'processing-status');
  const processing = new ProcessingStatus(() => {}, directory, { pi: statusAdapters.pi });
  t.after(() => processing.close());
  const command = { command: 'claude', args: ['--resume'] };
  assert.deepEqual(
    await processing.observeRunAndPrepareLaunch('unreported', { panelType: 'claude', command, directory }),
    {
      command,
      extraEnvironment: {},
    },
  );
  const unreported: Run = { id: 'unreported', projectId: 'project', panelId: 'one', state: 'running' };
  processing.trackRunState(unreported);
  assert.equal(processing.findProcessingState(unreported, 'claude'), undefined);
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

test('background panels retain independent memberships, exits remove them, and quitting preserves only configuration', async () => {
  const f = await fixture();
  try {
    const { project, launches } = await f.create('codex', 3);
    const [first, second, third] = launches.map(launch => launch.run);
    const showingIn = (state: ProcessingState) => showing(f.workbench.buildSnapshot(), project.id, state);
    const pairs = (...runs: Run[]) => runs.map(run => [run.panelId, run.id]);
    for (const run of launches.map(launch => launch.run))
      await f.send(run.id, { payload: { hook_event_name: 'SessionStart', source: 'startup' } });
    assert.deepEqual(
      showingIn('ready'),
      pairs(first, second, third),
      'fresh runs are listed as Ready before they accept a turn',
    );
    for (const run of [first, second]) await f.send(run.id, { payload: { hook_event_name: 'Stop' } });
    await f.send(third.id, { payload: { hook_event_name: 'PermissionRequest' } });
    const background = join(f.directory, 'background');
    await mkdir(background);
    const other = await f.create('codex', 1, background);
    await f.send(other.launches[0].run.id, { payload: { hook_event_name: 'Unclassified' } });
    assert.deepEqual(showingIn('ready'), []);
    assert.deepEqual(showingIn('done'), pairs(first, second));
    assert.deepEqual(showingIn('needs-input'), pairs(third));
    assert.deepEqual(showing(f.workbench.buildSnapshot(), other.project.id, 'error'), pairs(other.launches[0].run));
    await f.send(first.id, { payload: { hook_event_name: 'UserPromptSubmit' } });
    assert.equal(f.workbench.buildSnapshot().activeProjectId, other.project.id);
    assert.deepEqual(showingIn('done'), pairs(second), 'background membership continues updating');
    await f.send(second.id, { payload: { hook_event_name: 'PreToolUse', tool_name: 'request_user_input' } });
    assert.deepEqual(showingIn('needs-input'), pairs(second, third));
    for (const [run, code] of [
      [first, 0],
      [second, 2],
    ] as const) {
      await f.workbench.runs.sendInput(run.id, JSON.stringify({ exit: code }) + '\n');
      await until(
        () =>
          f.workbench
            .buildSnapshot()
            .projects.find(p => p.id === project.id)
            ?.residentPanels.some(p => p.id === run.panelId) === false,
      );
      assert.equal(statusOf(f.workbench.buildSnapshot(), run.id), undefined);
    }
    await f.workbench.closePanel(project.id, third.panelId);
    assert.ok(
      f.workbench
        .buildSnapshot()
        .projects.find(p => p.id === project.id)
        ?.residentPanels.every(panel => !panel.status),
    );
    await f.workbench.quit();
    const reopened = await Workbench.open(f.directory, false, createFakeTerminals());
    try {
      assert.ok(panelViews(reopened.buildSnapshot()).every(panel => !panel.run && !panel.status));
      assert.deepEqual(
        storedProjects(reopened.buildSnapshot()).find(p => p.id === other.project.id)?.residentPanels,
        other.project.residentPanels,
      );
      await reopened.activateProject(other.project.id);
      const fresh = runsOf(reopened.buildSnapshot())[0];
      assert.notEqual(fresh.id, other.launches[0].run.id);
      assert.equal(statusOf(reopened.buildSnapshot(), fresh.id), 'error');
    } finally {
      await reopened.quit();
    }
  } finally {
    await f.close();
  }
});

test('restarting a panel revokes old report credentials and never inherits Done', async () => {
  const f = await fixture();
  try {
    const {
      project,
      launches: [{ run }],
    } = await f.create();
    await f.send(run.id, { context: true, payload: { hook_event_name: 'Stop' } });
    const context = JSON.parse(firstCapture(f.output(run.id), /CONTEXT:([^\r\n]+)/));
    const target = join(f.directory, 'restart');
    await mkdir(target);
    const result = await f.workbench.editProject(project.id, {
      edit: { name: project.name, directory: target },
      restart: true,
    });
    const fresh = result.launches[0].run;
    await until(() => f.output(fresh.id).includes('STATUS-CLI-READY'));
    assert.notEqual(fresh.id, run.id);
    assert.equal(fresh.panelId, run.panelId);
    assert.equal(statusOf(f.workbench.buildSnapshot(), fresh.id), 'error');
    await f.send(fresh.id, { payload: { hook_event_name: 'SessionStart', source: 'startup' } });
    const response = await fetch(context.url, {
      method: 'POST',
      body: JSON.stringify({ ...context, payload: { hook_event_name: 'Unclassified' } }),
    });
    await response.text();
    assert.equal(response.status, 403);
    assert.equal(statusOf(f.workbench.buildSnapshot(), fresh.id), 'ready');
    await f.workbench.closePanel(project.id, fresh.panelId);
    assert.deepEqual(panelViews(f.workbench.buildSnapshot()), []);
  } finally {
    await f.close();
  }
});

test('launch failures use launch feedback and contribute no processing state or attention count', async context => {
  const directory = await testDirectory(context, 'processing-status');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, false, terminals);
  try {
    const missing = { command: join(directory, 'missing-cli'), args: [] };
    terminals.latest().missingCommands.add(missing.command);
    await workbench.saveSettings({
      launchCommands: { ...workbench.buildSnapshot().settings.launchCommands, codex: missing },
    });
    const result = await workbench.createProject({
      name: 'Launch failure',
      directory,
      total: 1,
      counts: panelCounts({ codex: 1 }),
    });
    assert.equal(result.launches[0].outcome, 'failed');
    assert.ok(panelViews(workbench.buildSnapshot()).every(panel => !panel.status));
  } finally {
    await workbench.quit();
  }
});

test('a terminal panel runs with no processing state, since its type reports none', async context => {
  const directory = await testDirectory(context, 'processing-status');
  const workbench = await Workbench.open(directory, false, createFakeTerminals());
  try {
    const created = await workbench.createProject({
      name: 'Terminal',
      directory,
      total: 1,
      counts: panelCounts({ terminal: 1 }),
    });
    assert.equal(created.launches[0].outcome, 'started');
    const run = created.launches[0].run;
    assert.equal(runsOf(workbench.buildSnapshot())[0].state, 'running');
    assert.equal(statusOf(workbench.buildSnapshot(), run.id), undefined);
  } finally {
    await workbench.quit();
  }
});
