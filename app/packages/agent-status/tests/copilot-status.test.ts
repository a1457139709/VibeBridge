import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ProcessingStatus } from '../processing-status';
import type { Run } from '../../../shared/model';
import type { ProcessingState } from '../processing-state';
import { testDirectory } from '../../../../tests/support/directory';
import { observeRun, prepareLaunch, type Payload } from './support/observation';

const userPrompt = { event: 'userPromptSubmitted', systemNotification: false, fromSubAgent: false };
const permissionPrompt = { event: 'notification', notification_type: 'permission_prompt', fromSubAgent: false };

async function started(t: TestContext) {
  const accept = await observeRun(t, 'copilot', { sessionId: 'session', fromSubAgent: false });
  return async (payload: Payload, expected: ProcessingState) =>
    assert.equal(await accept(payload), expected, JSON.stringify(payload));
}

test('Copilot maps each main-agent hook of the current session to its processing state', async t => {
  const check = await started(t);
  for (const source of ['new', 'resume', 'startup']) await check({ event: 'sessionStart', source }, 'ready');
  await check(userPrompt, 'busy');
  await check({ event: 'postToolUse' }, 'busy');
  await check(permissionPrompt, 'needs-input');
  await check({ event: 'postToolUse' }, 'busy');
  await check({ event: 'notification', notification_type: 'elicitation_dialog' }, 'needs-input');
  await check({ event: 'postToolUseFailure' }, 'busy');
  await check({ event: 'agentStop' }, 'done');
  await check(userPrompt, 'busy');
  await check({ event: 'errorOccurred', errorContext: 'model_call' }, 'error');
  await check(userPrompt, 'busy');
  await check({ event: 'sessionEnd' }, 'busy');
  await check({ event: 'unclassified' }, 'error');
});

test('a Copilot notification that is not a request for input keeps the current state', async t => {
  const check = await started(t);
  await check(userPrompt, 'busy');
  await check(permissionPrompt, 'needs-input');
  for (const notification_type of ['shell_completed', 'agent_completed', 'agent_idle'])
    await check({ event: 'notification', notification_type }, 'needs-input');
  await check({ event: 'agentStop' }, 'done');
  for (const notification_type of ['shell_completed', 'agent_completed', 'agent_idle'])
    await check({ event: 'notification', notification_type }, 'done');
});

test('Copilot leaves Error when a retried model call recovers with a tool, the end of the turn or a prompt', async t => {
  for (const recovery of [
    [{ event: 'postToolUse' }, 'busy'],
    [{ event: 'postToolUseFailure' }, 'busy'],
    [{ event: 'agentStop' }, 'done'],
    [userPrompt, 'busy'],
  ] as const) {
    const check = await started(t);
    await check(userPrompt, 'busy');
    for (let attempt = 0; attempt < 6; attempt++)
      await check({ event: 'errorOccurred', errorContext: 'model_call', recoverable: true }, 'error');
    await check(recovery[0], recovery[1]);
  }
});

test('a denied Copilot permission sends no hook, so the panel waits for input until the next user prompt', async t => {
  const check = await started(t);
  await check(userPrompt, 'busy');
  await check(permissionPrompt, 'needs-input');
  await check(userPrompt, 'busy');
});

test('a Copilot wait for input ends with the end of the turn or an error', async t => {
  for (const [ending, expected] of [
    [{ event: 'agentStop' }, 'done'],
    [{ event: 'errorOccurred', errorContext: 'model_call' }, 'error'],
  ] as const) {
    const check = await started(t);
    await check(userPrompt, 'busy');
    await check(permissionPrompt, 'needs-input');
    await check(ending, expected);
  }
});

test('a Copilot hook without a session is Error', async t => {
  const accept = await observeRun(t, 'copilot');
  assert.equal(await accept({ ...userPrompt, sessionId: 'session' }), 'busy');
  assert.equal(await accept({ event: 'agentStop', fromSubAgent: false }), 'error');
});

test('Copilot sub-agent prompts and turn ends neither switch the session nor change the state', async t => {
  const accept = await observeRun(t, 'copilot', { sessionId: 'session', fromSubAgent: false });
  await accept({ event: 'sessionStart', source: 'new' });
  assert.equal(await accept(userPrompt), 'busy');
  for (const [event, sessionId] of [
    ['userPromptSubmitted', 'sub-agent'],
    ['agentStop', 'sub-agent'],
    ['userPromptSubmitted', 'session'],
    ['agentStop', 'session'],
  ] as const) {
    assert.equal(await accept({ event, sessionId, systemNotification: false, fromSubAgent: true }), 'busy');
    assert.equal(accept.session(), 'session');
  }
  assert.equal(await accept({ event: 'agentStop' }), 'done');
});

test('a Copilot system notification prompt makes the panel busy without switching the session', async t => {
  const accept = await observeRun(t, 'copilot', { sessionId: 'session', fromSubAgent: false });
  await accept(userPrompt);
  assert.equal(await accept({ event: 'agentStop' }), 'done');
  assert.equal(await accept({ ...userPrompt, systemNotification: true }), 'busy');
  assert.equal(await accept({ ...userPrompt, sessionId: 'background', systemNotification: true }), 'busy');
  assert.equal(await accept({ event: 'agentStop', sessionId: 'background' }), 'busy');
  assert.equal(accept.session(), 'session');
  assert.equal(await accept({ event: 'agentStop' }), 'done');
});

test('after a Copilot fork the panel ignores the background session until the user prompts in it again', async t => {
  const accept = await observeRun(t, 'copilot', { fromSubAgent: false });
  await accept({ ...userPrompt, sessionId: 'original' });
  assert.equal(await accept({ event: 'sessionStart', source: 'new', sessionId: 'fork' }), 'ready');
  assert.equal(accept.session(), 'fork');
  assert.equal(await accept({ ...userPrompt, sessionId: 'fork' }), 'busy');
  assert.equal(await accept({ event: 'agentStop', sessionId: 'fork' }), 'done');
  for (const event of ['postToolUse', 'notification', 'errorOccurred', 'agentStop'])
    assert.equal(
      await accept({
        event,
        sessionId: 'original',
        notification_type: 'permission_prompt',
        errorContext: 'model_call',
      }),
      'done',
    );
  assert.equal(accept.session(), 'fork');
  assert.equal(await accept({ ...userPrompt, sessionId: 'original' }), 'busy');
  assert.equal(accept.session(), 'original');
  assert.equal(await accept({ event: 'agentStop', sessionId: 'fork' }), 'busy');
  assert.equal(await accept({ event: 'agentStop', sessionId: 'original' }), 'done');
});

test('a Copilot session that ended is no longer current and changes the state no more, until it is resumed', async t => {
  const accept = await observeRun(t, 'copilot', { sessionId: 'session', fromSubAgent: false });
  await accept(userPrompt);
  assert.equal(await accept({ event: 'sessionEnd' }), 'busy');
  assert.equal(accept.session(), undefined);
  for (const event of ['postToolUse', 'notification', 'errorOccurred', 'agentStop'])
    assert.equal(await accept({ event, notification_type: 'permission_prompt', errorContext: 'model_call' }), 'busy');
  assert.equal(accept.session(), undefined);
  assert.equal(await accept({ event: 'sessionStart', source: 'resume' }), 'ready');
  assert.equal(accept.session(), 'session');
  assert.equal(await accept({ event: 'agentStop' }), 'done');
});

test('a Copilot session is followed from its session start or user prompt, not from other hooks', async t => {
  const accept = await observeRun(t, 'copilot', { fromSubAgent: false });
  assert.equal(await accept({ event: 'agentStop', sessionId: 'unfollowed' }), 'error', 'no state is established');
  assert.equal(accept.session(), undefined);
  await accept({ ...userPrompt, sessionId: 'first' });
  assert.equal(accept.session(), 'first');
  await accept({ event: 'sessionStart', source: 'new', sessionId: 'second' });
  assert.equal(accept.session(), 'second');
});

test('Copilot launches with a private two-file plugin before the user arguments end, and cleanup removes it', async t => {
  const directory = await testDirectory(t, "copilot-status-'$");
  const resources = join(directory, 'resources');
  await mkdir(resources);
  const args = ['--plugin-dir', './mine', '--model', 'user-model', '--', '--plugin-dir=literal'];
  const prepared = await prepareLaunch(t, {
    panelType: 'copilot',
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
    assert.equal(
      /^ELECTRON_RUN_AS_NODE=1 '.+' '.+\/copilot-reporter\.cjs' '([a-zA-Z]+)'$/.exec(String(handler.bash))?.[1],
      event,
    );
  }
  await prepared.release();
  assert.deepEqual(await readdir(resources), []);
});

test('a Copilot launch whose plugin cannot be written starts with the original command and shows Error', async t => {
  const directory = await testDirectory(t, "copilot-status-'$");
  const processing = new ProcessingStatus(() => {}, join(directory, 'missing'));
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
