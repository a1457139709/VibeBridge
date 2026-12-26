import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { ProcessingState } from '../processing-state';
import { observeRun, type Payload } from './support/observation';

const isPayload = (value: unknown): value is Payload => typeof value === 'object' && value !== null;

interface Context {
  idle?: boolean;
  pendingMessages?: boolean;
}

async function started(t: TestContext) {
  const accept = await observeRun(t, 'pi');
  let idle = true,
    messages: Payload[] = [];
  const send = (event: Payload, context: Context = {}) => {
    if (context.idle !== undefined) idle = context.idle;
    if (event.type === 'agent_start') {
      idle = false;
      messages = [];
    }
    if (event.type === 'agent_settled') idle = true;
    const payload: Payload = { ...event, isIdle: idle, hasPendingMessages: context.pendingMessages ?? false };
    if (event.type === 'message_end' && isPayload(event.message)) messages.push(event.message);
    if (event.type === 'agent_end')
      payload.finalStopReason = messages.findLast(message => message.role === 'assistant')?.stopReason ?? null;
    return accept(payload);
  };
  await send({ type: 'session_start' });
  return async (event: Payload, expected: ProcessingState, context?: Context) =>
    assert.equal(await send(event, context), expected, JSON.stringify(event));
}
const assistant = (stopReason?: string) => ({ type: 'message_end', message: { role: 'assistant', stopReason } });

test('pi settles only with a final assistant outcome and keeps automatic retries Busy', async t => {
  const check = await started(t);
  await check({ type: 'session_start' }, 'ready');
  await check({ type: 'agent_start' }, 'busy');
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'ui_prompt_end' }, 'busy');
  await check({ type: 'tool_execution_end', isError: true }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_end' }, 'busy');
  await check({ type: 'auto_retry_start' }, 'busy');
  await check({ type: 'auto_retry_end', success: true }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'done');
  await check({ type: 'agent_start' }, 'busy');
  await check({ type: 'agent_settled' }, 'error');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('aborted'), 'busy');
  await check({ type: 'agent_settled' }, 'ready');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_settled' }, 'error');
});

test('pi final outcomes require settlement without queued continuation, and retries cannot finish a turn early', async t => {
  const check = await started(t);
  await check({ type: 'agent_start' }, 'busy');
  await check({ type: 'tool_execution_end', isError: true }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_end' }, 'busy');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'busy', { pendingMessages: true });
  await check({ type: 'agent_start' }, 'busy');
  await check({ type: 'agent_settled' }, 'error');
  for (const [stopReason, expected] of [
    ['stop', 'done'],
    ['error', 'error'],
    ['aborted', 'ready'],
    ['length', 'error'],
    ['toolUse', 'error'],
  ] as const) {
    await check({ type: 'agent_start' }, 'busy');
    await check(assistant(stopReason), 'busy');
    await check({ type: 'agent_end' }, 'busy');
    await check({ type: 'agent_settled' }, expected);
  }
});

test('pi session lifecycle facts with pending messages cannot report Ready', async t => {
  const check = await started(t);
  for (const type of ['session_start', 'session_switch', 'session_fork', 'session_tree'])
    await check({ type }, 'busy', { pendingMessages: true });
});

test('pi confirmed run cancellation returns Ready even without an aborted assistant message', async t => {
  const check = await started(t);
  for (const stopReason of ['error', 'stop', undefined]) {
    await check({ type: 'agent_start' }, 'busy');
    if (stopReason) await check(assistant(stopReason), 'busy');
    await check({ type: 'agent_end' }, 'busy');
    await check({ type: 'agent_settled', aborted: true }, 'ready');
  }
});

test('pi cancellation requires no pending work and does not hide extension UI waits or real failure', async t => {
  const check = await started(t);
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_settled', aborted: true }, 'busy', { pendingMessages: true });
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'agent_settled', aborted: true }, 'needs-input');
  await check({ type: 'ui_prompt_end' }, 'ready');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_settled', aborted: false }, 'error');
});

test('pi extension UI waits outlive unrelated tools and restore the latest effective idle or processing fact', async t => {
  const check = await started(t);
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'ui_prompt_end' }, 'ready');
  await check({ type: 'agent_start' }, 'busy');
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'tool_execution_start' }, 'needs-input');
  await check({ type: 'tool_execution_end', isError: true }, 'needs-input');
  await check({ type: 'agent_start' }, 'needs-input');
  await check({ type: 'ui_prompt_end' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'agent_settled' }, 'needs-input');
  await check({ type: 'ui_prompt_end' }, 'done');
});

test('pi recovers from threshold compaction failure within the same agent loop', async t => {
  const check = await started(t);
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('toolUse'), 'busy');
  await check({ type: 'tool_execution_end' }, 'busy');
  await check({ type: 'session_before_compact', reason: 'threshold' }, 'busy');
  await check({ type: 'session_compact_failed', reason: 'threshold', aborted: false, willRetry: false }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'done');
});

test('pi compaction waits for recovery or final settlement and manual compaction restores the prior idle result', async t => {
  const check = await started(t);
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy');
  await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'ready');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_end' }, 'busy');
  await check({ type: 'session_before_compact', reason: 'overflow', willRetry: true }, 'busy');
  await check({ type: 'session_compact_failed', reason: 'overflow', willRetry: false }, 'busy');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'done');
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy');
  await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'done');
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy');
  await check({ type: 'session_compact_failed', reason: 'manual', aborted: false, willRetry: false }, 'error');
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'session_before_compact', reason: 'threshold' }, 'busy');
  await check({ type: 'session_compact_failed', reason: 'threshold', aborted: false }, 'busy');
  await check({ type: 'agent_settled' }, 'error');
});

test('pi overlapping manual compactions retain the prior idle result until the last completion', async t => {
  const check = await started(t);
  for (const prior of ['ready', 'done', 'error'] as const) {
    if (prior !== 'ready') {
      await check({ type: 'agent_start' }, 'busy');
      await check(assistant(prior === 'done' ? 'stop' : 'error'), 'busy');
      await check({ type: 'agent_settled' }, prior);
    }
    await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
    await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
    await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'busy', { idle: false });
    await check({ type: 'session_compact', reason: 'manual', willRetry: false }, prior, { idle: true });
  }
});

test('pi manual completion respects pending work and UI waits, and new work supersedes its saved result', async t => {
  const check = await started(t);
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
  await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'busy', {
    idle: true,
    pendingMessages: true,
  });
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('error'), 'busy');
  await check({ type: 'agent_settled' }, 'error');
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
  await check({ type: 'ui_prompt_start' }, 'needs-input');
  await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'needs-input', { idle: true });
  await check({ type: 'ui_prompt_end' }, 'error');
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
  await check({ type: 'session_compact_failed', reason: 'manual', aborted: true, willRetry: false }, 'error', {
    idle: true,
  });
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'done');
  for (const reason of ['threshold', 'overflow']) {
    await check({ type: 'session_before_compact', reason, willRetry: true }, 'busy', { idle: false });
    await check({ type: 'session_compact', reason, willRetry: true }, 'busy');
    await check({ type: 'agent_start' }, 'busy');
    await check(assistant('stop'), 'busy');
    await check({ type: 'agent_settled' }, 'done');
  }
});

test('pi late manual completion preserves the outcome of a turn started by an earlier completion handler', async t => {
  const check = await started(t);
  await check({ type: 'session_before_compact', reason: 'manual' }, 'busy', { idle: false });
  await check({ type: 'agent_start' }, 'busy');
  await check(assistant('stop'), 'busy');
  await check({ type: 'agent_settled' }, 'done');
  await check({ type: 'session_compact', reason: 'manual', willRetry: false }, 'done', { idle: true });
});

test('pi reports the session ID its reporter forwards, following session replacement', async t => {
  const accept = await observeRun(t, 'pi');
  assert.equal(accept.session(), undefined, 'no session before the first report');
  await accept({ type: 'session_start', sessionId: 'first', isIdle: true, hasPendingMessages: false });
  assert.equal(accept.session(), 'first');
  await accept({ type: 'agent_start', sessionId: 'first', isIdle: false, hasPendingMessages: false });
  await accept({ type: 'unknown_event', sessionId: 'first' });
  assert.equal(accept.session(), 'first', 'an Error keeps the session');
  await accept({ type: 'session_start', sessionId: 'resumed', isIdle: true, hasPendingMessages: false });
  assert.equal(accept.session(), 'resumed');
  await accept({ type: 'agent_start', isIdle: false, hasPendingMessages: false });
  assert.equal(accept.session(), 'resumed', 'a fact without a session ID keeps the session');
  assert.equal(await accept({ type: 'session_shutdown' }), 'error', 'shutdown leaves the run unobserved');
  assert.equal(accept.session(), undefined, 'a shut-down session is no longer current');
});
