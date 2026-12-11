import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Payload } from '../app/main/agent-status/adapter';
import { antigravityStatusAdapter } from '../app/main/agent-status/antigravity/status';
import { statusReporters } from '../app/main/agent-status/status-reporters';
import { ProcessingStatus } from '../app/main/runs/processing-status';
import type { ProcessingState } from '../app/shared/processing-status';
import { observe } from './support/interpreter';

function started() {
  const accept = observe(antigravityStatusAdapter, { conversationId: 'conversation' });
  return Object.assign(
    (payload: Payload, expected: ProcessingState | undefined) =>
      assert.equal(accept(payload), expected, JSON.stringify(payload)),
    { session: accept.session },
  );
}

test('Antigravity maps each main-agent hook of a session to its processing state', () => {
  const check = started();
  check({ event: 'SessionStart' }, undefined);
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' }, 'busy');
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'ERROR' }, 'error');
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Unclassified' }, 'error');
});

test('an Antigravity session start records the session without showing Ready', () => {
  const check = started();
  assert.equal(check.session(), undefined);
  check({ event: 'SessionStart' }, undefined);
  assert.equal(check.session(), 'conversation');
  check({ event: 'PreInvocation' }, 'busy');
  assert.equal(check.session(), 'conversation');
});

test('an Antigravity stop with background work running stays busy until the stop after it ends', () => {
  const check = started();
  check({ event: 'SessionStart' }, undefined);
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: false, terminationReason: 'NO_TOOL_CALL' }, 'busy');
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
});

test('a background command ending after Antigravity stopped wakes the panel back to busy', () => {
  const check = started();
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  check({ event: 'PreInvocation' }, 'busy');
});

test('Antigravity sub-agent hooks leave the panel state as the main agent left it', () => {
  const check = started();
  const subAgent = { conversationId: 'sub-agent', rootConversationId: 'conversation' };
  check({ event: 'SessionStart', rootConversationId: 'conversation' }, undefined);
  check({ event: 'PreInvocation', ...subAgent }, undefined);
  check({ event: 'PreInvocation', rootConversationId: 'conversation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', ...subAgent }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  check({ event: 'PreInvocation', ...subAgent }, 'done');
  check({ event: 'PreToolUse', toolCallId: 'question', toolName: 'ask_question', ...subAgent }, 'done');
  check({ event: 'SessionStart', ...subAgent }, 'done');
  assert.equal(check.session(), 'conversation');
});

test('Antigravity drops hooks from other conversations and follows the latest session start', () => {
  const check = started();
  check({ event: 'SessionStart' }, undefined);
  check({ event: 'PreInvocation' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'done');
  check({ event: 'PreInvocation', conversationId: 'other' }, 'done');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'ERROR', conversationId: 'other' }, 'done');
  assert.equal(check.session(), 'conversation');
  check({ event: 'SessionStart', conversationId: 'next' }, 'done');
  assert.equal(check.session(), 'next');
  check({ event: 'PreInvocation', conversationId: 'next' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', conversationId: 'next' }, 'done');
});

test('Antigravity follows hooks that arrive before any session start, since -i can drop the first one', () => {
  const check = started();
  check({ event: 'PreInvocation', conversationId: 'unannounced' }, 'busy');
  check({ event: 'Stop', fullyIdle: true, terminationReason: 'NO_TOOL_CALL', conversationId: 'unannounced' }, 'done');
  assert.equal(check.session(), undefined);
});

test('an Antigravity session start without a conversation is Error', () => {
  const accept = observe(antigravityStatusAdapter);
  assert.equal(accept({ event: 'SessionStart' }), 'error');
  assert.equal(accept.session(), undefined);
});

test('Antigravity launches with the command unchanged, since its plugin is installed separately', async () => {
  const command = { command: 'agy', args: ['--model', 'user-model', '--', '--literal'] };
  const directory = resolve('work');
  assert.deepEqual(
    await antigravityStatusAdapter.prepare({ command, directory, resourceDirectory: resolve('work/missing') }),
    { command },
  );
});

test('an Antigravity launch hands its hooks the reporting context and shows Error until a hook reports', async t => {
  const directory = await mkdtemp(resolve('work/antigravity-status-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const processing = new ProcessingStatus(() => {}, directory, statusReporters);
  t.after(() => processing.close());
  const command = { command: 'agy', args: ['--model', 'user-model'] };
  const prepared = await processing.prepare('launch', { panelType: 'antigravity', command, directory });
  assert.deepEqual(prepared.command, command);
  assert.deepEqual(Object.keys(prepared.extraEnvironment), ['VIBEBRIDGE_STATUS_CONTEXT']);
  const context = JSON.parse(prepared.extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT);
  assert.equal(context.agent, 'antigravity');
  assert.equal(context.runId, 'launch');
  const run = { id: 'launch', projectId: 'project', panelId: 'panel', state: 'running' } as const;
  processing.trackRunState(run);
  assert.equal(processing.status(run, 'antigravity'), 'error');
});
