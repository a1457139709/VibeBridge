import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { testDirectory } from '../../../../tests/support/directory';
import { observeRun, prepareLaunch, type Payload } from './support/observation';

async function started(t: TestContext) {
  const accept = await observeRun(t, 'claude', { session_id: 'session' });
  await accept({ hook_event_name: 'SessionStart', source: 'startup' });
  return async (payload: Payload, expected: string) =>
    assert.equal(await accept(payload), expected, JSON.stringify(payload));
}

test('Claude separates blocking input and individual tool failure from a failed main turn', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'SessionStart' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' }, 'busy');
  await check({ hook_event_name: 'Elicitation' }, 'needs-input');
  await check({ hook_event_name: 'ElicitationResult' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', tool_use_id: 'approval' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUseFailure', tool_use_id: 'approval' }, 'busy');
  await check({ hook_event_name: 'PreCompact' }, 'busy');
  await check({ hook_event_name: 'SubagentStop' }, 'busy');
  await check({ hook_event_name: 'StopFailure' }, 'error');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'Stop' }, 'done');
});

test('Claude waits survive unrelated tools and resolve only with matching results or a new main-turn fact', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'question' }, 'needs-input');
  await check({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 'read' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_use_id: 'read' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'question' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'approved', tool_input_hash: 'approved-input' },
    'busy',
  );
  await check(
    { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input_hash: 'approved-input' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'other', tool_input_hash: 'other-input' },
    'needs-input',
  );
  await check(
    {
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'Bash',
      tool_use_id: 'approved',
      tool_input_hash: 'approved-input',
    },
    'busy',
  );
  await check({ hook_event_name: 'Elicitation', mcp_server_name: 'forms', elicitation_id: 'one' }, 'needs-input');
  await check({ hook_event_name: 'Elicitation', mcp_server_name: 'forms', elicitation_id: 'two' }, 'needs-input');
  await check({ hook_event_name: 'ElicitationResult', mcp_server_name: 'forms', elicitation_id: 'one' }, 'needs-input');
  await check({ hook_event_name: 'PreCompact' }, 'needs-input');
  await check({ hook_event_name: 'ElicitationResult', mcp_server_name: 'forms', elicitation_id: 'two' }, 'busy');
  await check({ hook_event_name: 'PostCompact' }, 'busy');
  await check({ hook_event_name: 'SessionStart', source: 'compact' }, 'busy');
  await check({ hook_event_name: 'PostToolUseFailure', tool_use_id: 'failed' }, 'busy');
  await check({ hook_event_name: 'StopFailure' }, 'error');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'PermissionRequest' }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'unrelated' }, 'needs-input');
  await check({ hook_event_name: 'Stop' }, 'done');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check({ hook_event_name: 'Stop' }, 'done');
});

test('indistinguishable concurrent Claude permission requests stay waiting until a main-turn fact resolves them', async t => {
  const check = await started(t);
  const tool = { tool_name: 'Bash', tool_input_hash: 'pwd' };
  await check({ hook_event_name: 'PreToolUse', tool_use_id: 'one', ...tool }, 'busy');
  await check({ hook_event_name: 'PreToolUse', tool_use_id: 'two', ...tool }, 'busy');
  await check({ hook_event_name: 'PermissionRequest', ...tool }, 'needs-input');
  await check({ hook_event_name: 'PostToolUse', tool_use_id: 'one', ...tool }, 'needs-input');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
});

test('an Error discards tools in progress, so a later permission request matches only tools started after it', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'before', tool_input_hash: 'same' },
    'busy',
  );
  await check({ hook_event_name: 'Unclassified' }, 'error');
  await check(
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'after', tool_input_hash: 'same' },
    'busy',
  );
  await check({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input_hash: 'same' }, 'needs-input');
  await check(
    { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'before', tool_input_hash: 'same' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'after', tool_input_hash: 'same' },
    'busy',
  );
});

test('replayed Claude prompt and elicitation identities cannot reopen completed work', async t => {
  const check = await started(t);
  const prompt = { hook_event_name: 'UserPromptSubmit', prompt_id: 'prompt' };
  await check(prompt, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'prompt' }, 'done');
  await check(prompt, 'done');
  const elicitation = { mcp_server_name: 'forms', elicitation_id: 'request', prompt_id: 'next' };
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'next' }, 'busy');
  await check({ hook_event_name: 'Elicitation', ...elicitation }, 'needs-input');
  await check({ hook_event_name: 'ElicitationResult', ...elicitation }, 'busy');
  await check({ hook_event_name: 'Elicitation', ...elicitation }, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'next' }, 'done');
  await check({ hook_event_name: 'ElicitationResult', ...elicitation }, 'done');
});

test('Claude child activity and identifiable old session, prompt and tool events cannot change the main run', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'SessionStart', source: 'clear', session_id: 'current' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'current', prompt_id: 'old' }, 'busy');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'current', prompt_id: 'new' }, 'busy');
  await check({ hook_event_name: 'Stop', session_id: 'current', agent_id: 'child' }, 'busy');
  await check({ hook_event_name: 'StopFailure', session_id: 'current', agent_id: 'child' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', agent_id: 'child', session_id: 'current' },
    'busy',
  );
  await check({ hook_event_name: 'SubagentStop', session_id: 'current' }, 'busy');
  await check({ hook_event_name: 'Stop', session_id: 'current', prompt_id: 'old' }, 'busy');
  await check({ hook_event_name: 'PostToolUse', session_id: 'current', prompt_id: 'new', tool_use_id: 'tool' }, 'busy');
  await check({ hook_event_name: 'Stop', session_id: 'current', prompt_id: 'new' }, 'done');
  await check({ hook_event_name: 'PostToolUse', session_id: 'current', prompt_id: 'new', tool_use_id: 'tool' }, 'done');
  await check({ hook_event_name: 'PreToolUse', session_id: 'current', prompt_id: 'new', tool_use_id: 'tool' }, 'done');
  await check({ hook_event_name: 'SessionStart', session_id: 'fresh', source: 'clear' }, 'ready');
  await check({ hook_event_name: 'Stop', session_id: 'current' }, 'ready');
  await check({ hook_event_name: 'SessionStart', session_id: 'current', source: 'startup' }, 'ready');
});

test('a Claude main Stop with any running Spawned Task stays Busy; the turn ends only when none run', async t => {
  const check = await started(t);
  const stop = (background_tasks?: unknown) => ({ hook_event_name: 'Stop', background_tasks });
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check(stop([{ type: 'subagent', status: 'running' }]), 'busy');
  await check(stop([{ type: 'shell', status: 'running' }]), 'busy');
  await check(
    stop([
      { type: 'shell', status: 'completed' },
      { type: 'subagent', status: 'running' },
    ]),
    'busy',
  );
  await check(stop([]), 'done');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check(stop([{ type: 'shell', status: 'completed' }]), 'done');
  await check({ hook_event_name: 'UserPromptSubmit' }, 'busy');
  await check(stop(), 'done');
});

test('a Claude turn woken by its finished Spawned Task stays Busy, and blocking input still takes priority', async t => {
  const check = await started(t);
  const running = [{ type: 'subagent', status: 'running' }];
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'asked' }, 'busy');
  await check({ hook_event_name: 'PreToolUse', prompt_id: 'asked', tool_name: 'Agent', tool_use_id: 'spawn' }, 'busy');
  await check({ hook_event_name: 'PostToolUse', prompt_id: 'asked', tool_name: 'Agent', tool_use_id: 'spawn' }, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'asked', background_tasks: running }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', agent_id: 'child', tool_name: 'Read', tool_use_id: 'child-read' },
    'busy',
  );
  await check({ hook_event_name: 'Stop', agent_id: 'child' }, 'busy');
  await check({ hook_event_name: 'SubagentStop', agent_id: 'child' }, 'busy');
  await check(
    { hook_event_name: 'PreToolUse', prompt_id: 'asked', tool_name: 'AskUserQuestion', tool_use_id: 'question' },
    'needs-input',
  );
  await check(
    { hook_event_name: 'PostToolUse', prompt_id: 'asked', tool_name: 'AskUserQuestion', tool_use_id: 'question' },
    'busy',
  );
  await check({ hook_event_name: 'PermissionRequest', prompt_id: 'asked', tool_use_id: 'approval' }, 'needs-input');
  await check({ hook_event_name: 'Stop', prompt_id: 'asked', background_tasks: running }, 'busy');
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'woken' }, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'woken', background_tasks: [] }, 'done');
});

test('resuming the current Claude session keeps tracking it when its own SessionEnd arrives after the new SessionStart', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'earlier' }, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'earlier' }, 'done');
  await check({ hook_event_name: 'SessionStart', source: 'resume', prompt_id: 'resume' }, 'ready');
  await check({ hook_event_name: 'SessionEnd', source: 'resume', prompt_id: 'resume' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'after' }, 'busy');
  await check({ hook_event_name: 'Stop', prompt_id: 'after' }, 'done');
});

test('switching Claude sessions with /clear, /resume or a fork shows Ready and drops the old session', async t => {
  const check = await started(t);
  await check({ hook_event_name: 'UserPromptSubmit', prompt_id: 'work' }, 'busy');
  await check(
    { hook_event_name: 'Stop', prompt_id: 'work', background_tasks: [{ type: 'shell', status: 'running' }] },
    'busy',
  );
  await check({ hook_event_name: 'SessionEnd', source: 'clear', prompt_id: 'clear' }, 'busy');
  await check({ hook_event_name: 'SessionStart', source: 'clear', session_id: 'cleared', prompt_id: 'clear' }, 'ready');
  await check({ hook_event_name: 'Stop', prompt_id: 'work' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'cleared', prompt_id: 'next' }, 'busy');
  await check({ hook_event_name: 'SessionEnd', session_id: 'cleared', source: 'resume', prompt_id: 'pick' }, 'busy');
  await check({ hook_event_name: 'SessionStart', source: 'resume', session_id: 'resumed', prompt_id: 'pick' }, 'ready');
  await check({ hook_event_name: 'Stop', session_id: 'cleared', prompt_id: 'next' }, 'ready');
  await check({ hook_event_name: 'SessionStart', source: 'fork', session_id: 'forked' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'resumed', prompt_id: 'late' }, 'ready');
  await check({ hook_event_name: 'UserPromptSubmit', session_id: 'forked', prompt_id: 'branch' }, 'busy');
  await check({ hook_event_name: 'Stop', session_id: 'forked', prompt_id: 'branch' }, 'done');
});

test('Claude reports the current session ID, following /clear and /resume but not late facts of old sessions', async t => {
  const accept = await observeRun(t, 'claude');
  assert.equal(accept.session(), undefined, 'no session before the first report');
  await accept({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'first' });
  assert.equal(accept.session(), 'first');
  await accept({ hook_event_name: 'SessionEnd', session_id: 'first', source: 'clear', prompt_id: 'clear' });
  await accept({ hook_event_name: 'SessionStart', session_id: 'cleared', source: 'clear', prompt_id: 'clear' });
  assert.equal(accept.session(), 'cleared');
  await accept({ hook_event_name: 'UserPromptSubmit', session_id: 'first', prompt_id: 'late' });
  assert.equal(accept.session(), 'cleared', 'a late fact of a retired session does not switch back');
  await accept({ hook_event_name: 'SessionStart', session_id: 'first', source: 'resume', prompt_id: 'pick' });
  await accept({ hook_event_name: 'SessionEnd', session_id: 'first', source: 'resume', prompt_id: 'pick' });
  assert.equal(accept.session(), 'first', 'resuming keeps the resumed session when its paired SessionEnd arrives late');
  await accept({ hook_event_name: 'StopFailure', session_id: 'first' });
  assert.equal(accept.session(), 'first', 'an Error keeps session identity');
  await accept({ hook_event_name: 'SessionEnd', session_id: 'first', source: 'other' });
  assert.equal(accept.session(), undefined, 'an ended session is no longer current');
});

test('a Claude run whose hooks were trusted after startup reports the session of its first main fact', async t => {
  const accept = await observeRun(t, 'claude');
  await accept({ hook_event_name: 'UserPromptSubmit', session_id: 'trusted-late', prompt_id: 'one' });
  assert.equal(accept.session(), 'trusted-late');
});

test('Claude launch preparation keeps invocation settings, existing hooks and files, including relative paths', async t => {
  const directory = await testDirectory(t, "claude-status-'$");
  const resources = join(directory, 'resources');
  await mkdir(resources);
  const original = {
    model: 'fixture-model',
    permissions: { allow: ['Read'] },
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'printf "EXISTING-HOOK\\n"' }] }],
    },
  };
  const prepare = (args: string[]) =>
    prepareLaunch(t, {
      panelType: 'claude',
      command: { command: 'claude', args },
      directory,
      resourceDirectory: resources,
    });
  const file = join(directory, 'settings with spaces.json');
  await writeFile(file, JSON.stringify(original));
  for (const option of [['--settings', JSON.stringify(original)], ['--settings=./settings with spaces.json']]) {
    const prepared = await prepare([...option, '--', '--settings=literal-prompt']);
    const launched = prepared.command.args;
    assert.deepEqual(launched.slice(-2), ['--', '--settings=literal-prompt']);
    const value = launched[launched.lastIndexOf('--settings', launched.indexOf('--')) + 1];
    const effective = JSON.parse(value.startsWith('{') ? value : await readFile(value, 'utf8'));
    assert.equal(effective.model, 'fixture-model');
    assert.deepEqual(effective.permissions, original.permissions);
    assert.deepEqual(effective.hooks.UserPromptSubmit[0], original.hooks.UserPromptSubmit[0]);
    assert.match(
      effective.hooks.UserPromptSubmit[1].hooks[0].command,
      /^ELECTRON_RUN_AS_NODE=1 '.+' '.+\/claude-reporter\.cjs'$/,
    );
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), original, 'the user file is never rewritten');
    await prepared.release();
    assert.deepEqual(await readdir(resources), []);
  }
  for (const value of ['{"hooks":{"Stop":42}}', './missing-settings.json']) {
    const { command, extraEnvironment } = await prepare(['--settings', value]);
    assert.deepEqual(command, { command: 'claude', args: ['--settings', value] });
    assert.deepEqual(extraEnvironment, {}, 'settings that cannot be extended launch the original command');
  }
});
