import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Payload } from '../app/main/agent-status/adapter';
import { copilotStatusAdapter } from '../app/main/agent-status/copilot/status';
import { statusAdapters } from '../app/main/agent-status/status-adapters';
import { ProcessingStatus } from '../app/main/runs/processing-status';
import type { Run } from '../app/shared/model';
import type { ProcessingState } from '../app/shared/processing-status';
import { observe } from './support/interpreter';

const userPrompt = { event: 'userPromptSubmitted', systemNotification: false, fromSubAgent: false };
const permissionPrompt = { event: 'notification', notification_type: 'permission_prompt', fromSubAgent: false };

function started() {
  const accept = observe(copilotStatusAdapter, { sessionId: 'session', fromSubAgent: false });
  return (payload: Payload, expected: ProcessingState | undefined) =>
    assert.equal(accept(payload), expected, JSON.stringify(payload));
}

test('Copilot maps each main-agent hook of the current session to its processing state', () => {
  const check = started();
  for (const source of ['new', 'resume', 'startup']) check({ event: 'sessionStart', source }, 'ready');
  check(userPrompt, 'busy');
  check({ event: 'postToolUse' }, 'busy');
  check(permissionPrompt, 'needs-input');
  check({ event: 'postToolUse' }, 'busy');
  check({ event: 'notification', notification_type: 'elicitation_dialog' }, 'needs-input');
  check({ event: 'postToolUseFailure' }, 'busy');
  check({ event: 'agentStop' }, 'done');
  check(userPrompt, 'busy');
  check({ event: 'errorOccurred', errorContext: 'model_call' }, 'error');
  check(userPrompt, 'busy');
  check({ event: 'sessionEnd' }, 'busy');
  check({ event: 'unclassified' }, 'error');
});

test('a Copilot notification that is not a request for input keeps the current state', () => {
  const check = started();
  check(userPrompt, 'busy');
  check(permissionPrompt, 'needs-input');
  for (const notification_type of ['shell_completed', 'agent_completed', 'agent_idle'])
    check({ event: 'notification', notification_type }, 'needs-input');
  check({ event: 'agentStop' }, 'done');
  for (const notification_type of ['shell_completed', 'agent_completed', 'agent_idle'])
    check({ event: 'notification', notification_type }, 'done');
});

test('Copilot leaves Error when a retried model call recovers with a tool, the end of the turn or a prompt', () => {
  for (const recovery of [
    [{ event: 'postToolUse' }, 'busy'],
    [{ event: 'postToolUseFailure' }, 'busy'],
    [{ event: 'agentStop' }, 'done'],
    [userPrompt, 'busy'],
  ] as const) {
    const check = started();
    check(userPrompt, 'busy');
    for (let attempt = 0; attempt < 6; attempt++)
      check({ event: 'errorOccurred', errorContext: 'model_call', recoverable: true }, 'error');
    check(recovery[0], recovery[1]);
  }
});

test('a denied Copilot permission sends no hook, so the panel waits for input until the next user prompt', () => {
  const check = started();
  check(userPrompt, 'busy');
  check(permissionPrompt, 'needs-input');
  check(userPrompt, 'busy');
});

test('a Copilot wait for input ends with the end of the turn or an error', () => {
  for (const [ending, expected] of [
    [{ event: 'agentStop' }, 'done'],
    [{ event: 'errorOccurred', errorContext: 'model_call' }, 'error'],
  ] as const) {
    const check = started();
    check(userPrompt, 'busy');
    check(permissionPrompt, 'needs-input');
    check(ending, expected);
  }
});

test('a Copilot hook without a session is Error', () => {
  const accept = observe(copilotStatusAdapter);
  assert.equal(accept({ event: 'agentStop', fromSubAgent: false }), 'error');
});

test('Copilot sub-agent prompts and turn ends neither switch the session nor change the state', () => {
  const accept = observe(copilotStatusAdapter, { sessionId: 'session', fromSubAgent: false });
  accept({ event: 'sessionStart', source: 'new' });
  assert.equal(accept(userPrompt), 'busy');
  for (const [event, sessionId] of [
    ['userPromptSubmitted', 'sub-agent'],
    ['agentStop', 'sub-agent'],
    ['userPromptSubmitted', 'session'],
    ['agentStop', 'session'],
  ] as const) {
    assert.equal(accept({ event, sessionId, systemNotification: false, fromSubAgent: true }), 'busy');
    assert.equal(accept.session(), 'session');
  }
  assert.equal(accept({ event: 'agentStop' }), 'done');
});

test('a Copilot system notification prompt makes the panel busy without switching the session', () => {
  const accept = observe(copilotStatusAdapter, { sessionId: 'session', fromSubAgent: false });
  accept(userPrompt);
  assert.equal(accept({ event: 'agentStop' }), 'done');
  assert.equal(accept({ ...userPrompt, systemNotification: true }), 'busy');
  assert.equal(accept({ ...userPrompt, sessionId: 'background', systemNotification: true }), 'busy');
  assert.equal(accept({ event: 'agentStop', sessionId: 'background' }), 'busy');
  assert.equal(accept.session(), 'session');
  assert.equal(accept({ event: 'agentStop' }), 'done');
});

test('after a Copilot fork the panel ignores the background session until the user prompts in it again', () => {
  const accept = observe(copilotStatusAdapter, { fromSubAgent: false });
  accept({ ...userPrompt, sessionId: 'original' });
  assert.equal(accept({ event: 'sessionStart', source: 'new', sessionId: 'fork' }), 'ready');
  assert.equal(accept.session(), 'fork');
  assert.equal(accept({ ...userPrompt, sessionId: 'fork' }), 'busy');
  assert.equal(accept({ event: 'agentStop', sessionId: 'fork' }), 'done');
  for (const event of ['postToolUse', 'notification', 'errorOccurred', 'agentStop'])
    assert.equal(
      accept({ event, sessionId: 'original', notification_type: 'permission_prompt', errorContext: 'model_call' }),
      'done',
    );
  assert.equal(accept.session(), 'fork');
  assert.equal(accept({ ...userPrompt, sessionId: 'original' }), 'busy');
  assert.equal(accept.session(), 'original');
  assert.equal(accept({ event: 'agentStop', sessionId: 'fork' }), 'busy');
  assert.equal(accept({ event: 'agentStop', sessionId: 'original' }), 'done');
});

test('a Copilot session that ended is no longer current and changes the state no more, until it is resumed', () => {
  const accept = observe(copilotStatusAdapter, { sessionId: 'session', fromSubAgent: false });
  accept(userPrompt);
  assert.equal(accept({ event: 'sessionEnd' }), 'busy');
  assert.equal(accept.session(), undefined);
  for (const event of ['postToolUse', 'notification', 'errorOccurred', 'agentStop'])
    assert.equal(accept({ event, notification_type: 'permission_prompt', errorContext: 'model_call' }), 'busy');
  assert.equal(accept.session(), undefined);
  assert.equal(accept({ event: 'sessionStart', source: 'resume' }), 'ready');
  assert.equal(accept.session(), 'session');
  assert.equal(accept({ event: 'agentStop' }), 'done');
});

test('a Copilot session is followed from its session start or user prompt, not from other hooks', () => {
  const accept = observe(copilotStatusAdapter, { fromSubAgent: false });
  assert.equal(accept({ event: 'agentStop', sessionId: 'unfollowed' }), undefined);
  assert.equal(accept.session(), undefined);
  accept({ ...userPrompt, sessionId: 'first' });
  assert.equal(accept.session(), 'first');
  accept({ event: 'sessionStart', source: 'new', sessionId: 'second' });
  assert.equal(accept.session(), 'second');
});

test('Copilot launches with a private two-file plugin before the user arguments end, and cleanup removes it', async () => {
  const directory = await mkdtemp(resolve("work/copilot-status-'$-"));
  try {
    const resources = join(directory, 'resources');
    await mkdir(resources);
    const args = ['--plugin-dir', './mine', '--model', 'user-model', '--', '--plugin-dir=literal'];
    const prepared = await copilotStatusAdapter.addStatusReporter({
      command: { command: 'copilot', args },
      directory,
      resourceDirectory: resources,
    });
    const launched = prepared.command.args;
    const plugin = launched[launched.lastIndexOf('--plugin-dir', launched.indexOf('--')) + 1];
    assert.deepEqual(launched, [...args.slice(0, 4), '--plugin-dir', plugin, ...args.slice(4)]);
    assert.equal(dirname(plugin), resources);
    assert.equal((await stat(plugin)).mode & 0o777, 0o700);
    assert.deepEqual((await readdir(plugin)).sort(), ['hooks.json', 'plugin.json']);
    const manifest = JSON.parse(await readFile(join(plugin, 'plugin.json'), 'utf8'));
    assert.deepEqual(Object.keys(manifest), ['name']);
    const { version, hooks } = JSON.parse(await readFile(join(plugin, 'hooks.json'), 'utf8'));
    assert.equal(version, 1);
    assert.deepEqual(Object.keys(hooks).sort(), [
      'agentStop',
      'errorOccurred',
      'notification',
      'postToolUse',
      'postToolUseFailure',
      'sessionEnd',
      'sessionStart',
      'userPromptSubmitted',
    ]);
    for (const [event, [handler, ...others]] of Object.entries<Payload[]>(hooks)) {
      assert.deepEqual(others, []);
      assert.equal(handler.type, 'command');
      assert.ok(typeof handler.timeoutSec === 'number' && handler.timeoutSec > 0);
      assert.match(String(handler.bash), /copilot-reporter\.cjs' '([a-zA-Z]+)'$/);
      assert.equal(/'([a-zA-Z]+)'$/.exec(String(handler.bash))?.[1], event);
    }
    await prepared.cleanup?.();
    assert.deepEqual(await readdir(resources), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a Copilot launch whose plugin cannot be written starts with the original command and shows Error', async t => {
  const directory = await mkdtemp(resolve("work/copilot-status-'$-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const processing = new ProcessingStatus(() => {}, join(directory, 'missing'), statusAdapters);
  t.after(() => processing.close());
  const command = { command: 'copilot', args: ['--model', 'user-model'] };
  assert.deepEqual(
    await processing.observeRunAndPrepareLaunch('unprepared', { panelType: 'copilot', command, directory }),
    {
      command,
      extraEnvironment: {},
    },
  );
  const run: Run = { id: 'unprepared', projectId: 'project', panelId: 'panel', state: 'running' };
  processing.trackRunState(run);
  assert.equal(processing.findProcessingState(run, 'copilot'), 'error');
});
