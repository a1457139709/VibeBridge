import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { observeRun, type Payload } from './support/observation';

async function started(t: TestContext, defaults: Payload = {}) {
  const accept = await observeRun(t, 'codex', { session_id: 'session', ...defaults });
  await accept({ hook_event_name: 'SessionStart', source: 'startup' });
  return async (payload: Payload, expected: string) =>
    assert.equal(await accept(payload), expected, JSON.stringify(payload));
}

test('Codex waiting, compaction and native interruption preserve turn semantics', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'SessionStart', source: 'startup' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', tool_use_id: 'approval' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'shell', tool_use_id: 'approval' }, 'busy');
  await check({ hook_event_name: 'PreCompact' }, 'busy');
  await check({ hook_event_name: 'SessionStart', source: 'compact' }, 'busy');
  await check({ hook_event_name: 'SubagentStop' }, 'busy');
  await check({ hook_event_name: 'Interrupt' }, 'busy');
  await check({ hook_event_name: 'Interrupt', turn_id: 'turn' }, 'ready');
  await check({ hook_event_name: 'PreToolUse', tool_name: 'request_user_input' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'request_user_input' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', tool_name: 'request_user_input', tool_use_id: 'question' },
    'needs-input',
  );
  await check({ hook_event_name: 'PostToolUse', tool_name: 'request_user_input', tool_use_id: 'question' }, 'busy');
  await check({ hook_event_name: 'Stop' }, 'done');
  await check({ hook_event_name: 'SessionEnd' }, 'done');
});

test('Codex child events, other sessions and retired sessions cannot change the main run', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'one' }, 'busy');
  for (const hook_event_name of ['SubagentStart', 'PreToolUse', 'PostToolUse', 'SubagentStop', 'Stop']) {
    await check({ hook_event_name, agent_id: 'child', turn_id: 'child-turn' }, 'busy');
  }
  await check({ hook_event_name: 'Stop', session_id: 'another', turn_id: 'one' }, 'busy');
  await check({ hook_event_name: 'SessionEnd' }, 'busy');
  await check({ hook_event_name: 'SessionStart', session_id: 'fresh', source: 'clear' }, 'ready');
  await check({ hook_event_name: 'Stop', turn_id: 'one' }, 'ready');
});

test('a Codex report without session identity is Error', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'turn' }, 'busy');
  await check({ hook_event_name: 'Stop', session_id: undefined }, 'error');
});

test('Codex permission waits survive unrelated tool activity and end on the matching tool result', async t => {
  const check = await started(t, { turn_id: 'turn' });
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', tool_use_id: 'approval', tool_name: 'Bash' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'other', tool_name: 'Bash' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'approval', tool_name: 'Bash' }, 'busy');
  await check({ hook_event_name: 'PreToolUse', tool_use_id: 'retry', tool_name: 'Bash' }, 'busy');
  await check({ hook_event_name: 'Interrupt' }, 'ready');
});

test('Codex permission requests without tool identity cannot be resolved by unrelated results', async t => {
  const check = await started(t, { turn_id: 'turn' });
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'other' }, 'needs-input');
  await check({ hook_event_name: 'Stop' }, 'done');
});

test('Codex structured questions wait for the user until their own tool result', async t => {
  const check = await started(t, { turn_id: 'turn' });
  const ask = (tool_use_id?: string) => ({
    hook_event_name: 'PreToolUse',
    tool_name: 'request_user_input',
    tool_use_id,
  });
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check(ask('question'), 'needs-input');
  await check({ hook_event_name: 'PreToolUse', tool_use_id: 'read', tool_name: 'Bash' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'read', tool_name: 'Bash' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'question', tool_name: 'request_user_input' }, 'busy');
  await check(ask(), 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'request_user_input' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', tool_use_id: 'approval', tool_name: 'Bash' }, 'needs-input');
  await check(ask('both'), 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'both', tool_name: 'request_user_input' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'approval', tool_name: 'Bash' }, 'busy');
  await check({ ...ask('child'), agent_id: 'child' }, 'busy');
});

test('an unanswered Codex async question shows Needs input through later tools, compaction, new turn IDs and Stop', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'asked' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', turn_id: 'asked', tool_name: 'request_user_input_async', tool_use_id: 'async' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PostToolUse', turn_id: 'asked', tool_name: 'request_user_input_async', tool_use_id: 'async' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PreToolUse', turn_id: 'asked', tool_name: 'Bash', tool_use_id: 'build' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PostToolUse', turn_id: 'asked', tool_name: 'Bash', tool_use_id: 'build' },
    'needs-input',
  );
  await check({ hook_event_name: 'PreCompact', turn_id: 'asked' }, 'needs-input');
  await check({ hook_event_name: 'SessionStart', source: 'compact' }, 'needs-input');
  await check({ hook_event_name: 'PostCompact', turn_id: 'asked' }, 'needs-input');
  await check({ hook_event_name: 'Stop', turn_id: 'asked' }, 'needs-input');
  await check(
    { hook_event_name: 'PreToolUse', turn_id: 'continued', tool_name: 'Bash', tool_use_id: 'later' },
    'needs-input',
  );
  await check({ hook_event_name: 'Stop', turn_id: 'continued' }, 'needs-input');
  await check({ hook_event_name: 'SubagentStop', agent_id: 'child', turn_id: 'continued' }, 'needs-input');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'answered' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'answered' }, 'done');
});

test('any user input, an interruption, a new session or an Error clears an unanswered Codex async question', async t => {
  const check = await started(t);
  const ask = (turn_id: string) =>
    check(
      {
        hook_event_name: 'PreToolUse',
        turn_id,
        tool_name: 'request_user_input_async',
        tool_use_id: `${turn_id}-async`,
      },
      'needs-input',
    );
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'steered' }, 'busy');
  await ask('steered');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'steered' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'steered' }, 'done');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'interrupted' }, 'busy');
  await ask('interrupted');
  await check({ hook_event_name: 'Interrupt', turn_id: 'interrupted' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'cleared' }, 'busy');
  await ask('cleared');
  await check({ hook_event_name: 'SessionStart', source: 'clear', session_id: 'fresh' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'fresh', turn_id: 'failed' }, 'busy');
  await check(
    {
      hook_event_name: 'PreToolUse',
      session_id: 'fresh',
      turn_id: 'failed',
      tool_name: 'request_user_input_async',
      tool_use_id: 'lost',
    },
    'needs-input',
  );
  await check({ hook_event_name: 'Unknown', session_id: 'fresh', turn_id: 'failed' }, 'error');
  await check(
    { hook_event_name: 'PreToolUse', session_id: 'fresh', turn_id: 'failed', tool_name: 'Bash', tool_use_id: 'after' },
    'busy',
  );
});

test('Codex structured question waits end with the turn that asked them', async t => {
  const check = await started(t);
  const ask = (turn_id: string) =>
    check(
      { hook_event_name: 'PreToolUse', turn_id, tool_use_id: turn_id, tool_name: 'request_user_input' },
      'needs-input',
    );
  const tool = (turn_id: string) =>
    check({ hook_event_name: 'PreToolUse', turn_id, tool_use_id: `${turn_id}-tool`, tool_name: 'Bash' }, 'busy');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'cancelled' }, 'busy');
  await ask('cancelled');
  await check({ hook_event_name: 'Interrupt', turn_id: 'cancelled' }, 'ready');
  await tool('cancelled');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'stopped' }, 'busy');
  await ask('stopped');
  await check({ hook_event_name: 'Stop', turn_id: 'stopped' }, 'done');
  await tool('stopped');
  await ask('abandoned');
  await tool('replacement');
  await ask('resubmitted');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'resubmitted' }, 'busy');
  await tool('resubmitted');
});

test('late Codex turns cannot overwrite a newer turn', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'old' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'old' }, 'done');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'new' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'old' }, 'busy');
});

test('fresh Codex facts recover after a missed prompt, and same-turn hook continuation returns to Busy', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'first' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'first' }, 'done');
  await check({ hook_event_name: 'UserPromptSubmit', turn_id: 'first' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'first' }, 'done');
  await check({ hook_event_name: 'PreToolUse', turn_id: 'next', tool_name: 'Bash', tool_use_id: 'fresh' }, 'busy');
  await check({ hook_event_name: 'Stop', turn_id: 'first' }, 'busy');
});

test('Codex reports the current session ID, following new and resumed sessions but not late facts of old sessions', async t => {
  const accept = await observeRun(t, 'codex');
  assert.equal(accept.session(), undefined, 'no session before the first report');
  await accept({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'first' });
  assert.equal(accept.session(), 'first');
  await accept({ hook_event_name: 'SessionStart', source: 'clear', session_id: 'cleared' });
  assert.equal(accept.session(), 'cleared');
  await accept({ hook_event_name: 'UserPromptSubmit', session_id: 'first', turn_id: 'late' });
  assert.equal(accept.session(), 'cleared', 'a late fact of a retired session does not switch back');
  await accept({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'first' });
  assert.equal(accept.session(), 'first');
  await accept({ hook_event_name: 'UserPromptSubmit', turn_id: 'turn' });
  assert.equal(accept.session(), 'first', 'a fact without session identity is Error and keeps the session');
  await accept({ hook_event_name: 'SessionEnd', session_id: 'first' });
  assert.equal(accept.session(), undefined, 'an ended session is no longer current');
  await accept({ hook_event_name: 'UserPromptSubmit', session_id: 'trusted-late', turn_id: 'one' });
  assert.equal(
    accept.session(),
    'trusted-late',
    'a fresh main fact establishes the session when no SessionStart was seen',
  );
});
