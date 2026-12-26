import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ProcessingStatus } from '../processing-status';
import type { ProcessingState } from '../processing-state';
import { testDirectory } from '../../../../tests/support/directory';
import { observeRun, type Payload } from './support/observation';

async function started(t: TestContext) {
  const accept = await observeRun(t, 'antigravity', { conversationId: 'conversation' });
  return Object.assign(
    async (payload: Payload, expected: ProcessingState) =>
      assert.equal(await accept(payload), expected, JSON.stringify(payload)),
    { session: accept.session },
  );
}

test('Antigravity maps each main-agent hook of a session to its processing state', async t => {
  const check = await started(t);
  await check({ event: 'SessionStart' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'ERROR' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Unclassified' }, 'error');
});

const askQuestion = (id: string) => ({ toolCallId: id, toolName: 'ask_question' });

test('an Antigravity ask_question waits for input until the tool call with its id ends', async t => {
  const check = await started(t);
  await check({ event: 'SessionStart' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', ...askQuestion('first') }, 'needs-input');
  await check({ event: 'PreToolUse', ...askQuestion('second') }, 'needs-input');
  await check({ event: 'PostToolUse', toolCallId: 'unrelated', toolName: 'run_command' }, 'needs-input');
  await check({ event: 'PostToolUse', ...askQuestion('first') }, 'needs-input');
  await check({ event: 'PostToolUse', ...askQuestion('second') }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
});

test('an Antigravity wait left open by a turn that moved on no longer holds the panel waiting', async t => {
  const check = await started(t);
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', ...askQuestion('abandoned') }, 'needs-input');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
  await check({ event: 'PreToolUse', ...askQuestion('cancelled') }, 'needs-input');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
});

test('an Antigravity tool start other than an identified ask_question is Error', async t => {
  const check = await started(t);
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', toolCallId: 'call', toolName: 'run_command' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', toolName: 'ask_question' }, 'error');
});

test('an Antigravity wait is forgotten with the evidence an Error discards', async t => {
  const check = await started(t);
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', ...askQuestion('question') }, 'needs-input');
  await check({ event: 'Unclassified' }, 'error');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
});

test('an Antigravity session start records the session without showing Ready', async t => {
  const check = await started(t);
  assert.equal(check.session(), undefined);
  await check({ event: 'SessionStart' }, 'error');
  assert.equal(check.session(), 'conversation');
  await check({ event: 'PreInvocation' }, 'busy');
  assert.equal(check.session(), 'conversation');
});

test('an Antigravity stop with background work running stays busy until the stop after it ends', async t => {
  const check = await started(t);
  await check({ event: 'SessionStart' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: false, terminationReason: 'NO_TOOL_CALL' }, 'busy');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
});

test('a background command ending after Antigravity stopped wakes the panel back to busy', async t => {
  const check = await started(t);
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  await check({ event: 'PreInvocation' }, 'busy');
});

test('Antigravity sub-agent hooks leave the panel state as the main agent left it', async t => {
  const check = await started(t);
  const subAgent = { conversationId: 'sub-agent', rootConversationId: 'conversation' };
  await check({ event: 'SessionStart', rootConversationId: 'conversation' }, 'error');
  await check({ event: 'PreInvocation', ...subAgent }, 'error');
  await check({ event: 'PreInvocation', rootConversationId: 'conversation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', ...subAgent }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  await check({ event: 'PreInvocation', ...subAgent }, 'done');
  await check({ event: 'PreToolUse', toolCallId: 'question', toolName: 'ask_question', ...subAgent }, 'done');
  await check({ event: 'SessionStart', ...subAgent }, 'done');
  assert.equal(check.session(), 'conversation');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
});

test('an Antigravity wait from the session a new session start replaced no longer holds the panel waiting', async t => {
  const check = await started(t);
  await check({ event: 'SessionStart' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'PreToolUse', ...askQuestion('question') }, 'needs-input');
  await check({ event: 'SessionStart', conversationId: 'next' }, 'needs-input');
  await check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command', conversationId: 'next' }, 'busy');
});

test('Antigravity drops hooks from other conversations and follows the latest session start', async t => {
  const check = await started(t);
  await check({ event: 'SessionStart' }, 'error');
  await check({ event: 'PreInvocation' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  await check({ event: 'PreInvocation', conversationId: 'other' }, 'done');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'ERROR', conversationId: 'other' }, 'done');
  assert.equal(check.session(), 'conversation');
  await check({ event: 'SessionStart', conversationId: 'next' }, 'done');
  assert.equal(check.session(), 'next');
  await check({ event: 'PreInvocation', conversationId: 'next' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'busy');
  await check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', conversationId: 'next' }, 'done');
});

test('Antigravity follows hooks that arrive before any session start, since -i can drop the first one', async t => {
  const check = await started(t);
  await check({ event: 'PreInvocation', conversationId: 'unannounced' }, 'busy');
  await check(
    { event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', conversationId: 'unannounced' },
    'done',
  );
  assert.equal(check.session(), undefined);
});

test('an Antigravity session start without a conversation is Error', async t => {
  const accept = await observeRun(t, 'antigravity');
  assert.equal(await accept({ event: 'PreInvocation', conversationId: 'unannounced' }), 'busy');
  assert.equal(await accept({ event: 'SessionStart' }), 'error');
  assert.equal(accept.session(), undefined);
});

test('an Antigravity launch keeps its command, hands its hooks the reporting context and shows Error until a hook reports', async t => {
  const directory = await testDirectory(t, 'antigravity-status');
  const processing = new ProcessingStatus(() => {}, directory);
  t.after(() => processing.close());
  const command = { command: 'agy', args: ['--model', 'user-model', '--', '--literal'] };
  const prepared = await processing.observeRunAndPrepareLaunch('launch', {
    panelType: 'antigravity',
    command,
    directory,
  });
  assert.deepEqual(prepared.command, command);
  assert.deepEqual(Object.keys(prepared.extraEnvironment), ['VIBEBRIDGE_STATUS_CONTEXT']);
  const context = JSON.parse(prepared.extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT);
  assert.equal(context.agent, 'antigravity');
  assert.equal(context.runId, 'launch');
  const run = { id: 'launch', projectId: 'project', panelId: 'panel', state: 'running' } as const;
  processing.trackRunState(run);
  assert.equal(processing.findProcessingState(run, 'antigravity'), 'error');
});
