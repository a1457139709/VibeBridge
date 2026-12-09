import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { Payload } from '../app/main/agent-status/adapter';
import { openCodeStatusAdapter } from '../app/main/agent-status/opencode/status';
import type { ProcessingState } from '../app/shared/processing-status';
import { observe } from './support/interpreter';

const current = (currentSessionID: string | null, status?: string) => ({
  type: 'session.current',
  currentSessionID,
  status,
});
const event = (type: string, sessionID = 'root', fields: Payload = {}) => ({
  type,
  sessionID,
  currentSessionID: 'root',
  spawnedTaskRunning: false,
  ...fields,
});
const asked = (requestID: string, sessionID = 'root') => event('permission.asked', sessionID, { requestID });
const replied = (requestID: string, sessionID = 'root') => event('permission.replied', sessionID, { requestID });

function started(first: Payload = current('root', 'idle')) {
  const accept = observe(openCodeStatusAdapter);
  accept(first);
  const check = (payload: Payload, expected: ProcessingState) =>
    assert.equal(accept(payload), expected, JSON.stringify(payload));
  return Object.assign(check, { session: accept.session });
}

test('OpenCode maps each native fact of the current session to its processing state', () => {
  for (const [facts, expected] of [
    [[current(null)], 'ready'],
    [[current('root', 'idle')], 'ready'],
    [[current('root', 'running')], 'busy'],
    [[event('session.execution.started')], 'busy'],
    [[event('session.execution.started'), asked('per_1')], 'needs-input'],
    [[event('session.execution.started'), event('form.created', 'root', { formID: 'frm_1' })], 'needs-input'],
    [[event('session.execution.started'), asked('per_1'), replied('per_1')], 'busy'],
    [[event('session.execution.started'), event('session.execution.succeeded')], 'done'],
    [[event('session.execution.started'), event('session.execution.interrupted', 'root', { reason: 'user' })], 'ready'],
    [
      [event('session.execution.started'), event('session.execution.interrupted', 'root', { reason: 'shutdown' })],
      'error',
    ],
    [
      [event('session.execution.started'), event('session.execution.interrupted', 'root', { reason: 'superseded' })],
      'error',
    ],
    [
      [event('session.execution.started'), event('session.execution.interrupted', 'root', { reason: 'inactivity' })],
      'error',
    ],
    [[event('session.execution.started'), event('session.execution.interrupted', 'root', {})], 'error'],
    [[event('session.execution.started'), event('session.execution.failed')], 'error'],
    [[event('session.execution.started'), event('session.unrecognized')], 'error'],
    [[event('session.execution.started'), { observation: 'lost' }], 'error'],
    [[event('session.execution.started'), current('other', 'unknown')], 'error'],
  ] as const) {
    const accept = observe(openCodeStatusAdapter);
    assert.equal(facts.map(fact => accept(fact)).at(-1), expected, JSON.stringify(facts));
  }
});

test('a root success or user interrupt stays Busy while a Spawned Task runs', () => {
  for (const [ending, withoutSpawnedTask] of [
    [event('session.execution.succeeded'), 'done'],
    [event('session.execution.interrupted', 'root', { reason: 'user' }), 'ready'],
  ] as const) {
    const check = started();
    check(event('session.execution.started'), 'busy');
    check({ ...ending, spawnedTaskRunning: true }, 'busy');
    check(event('session.execution.started'), 'busy');
    check(ending, withoutSpawnedTask);
  }
});

test('a root success or user interrupt without a readable Spawned Task fact is Error', () => {
  for (const ending of [
    event('session.execution.succeeded', 'root', { spawnedTaskRunning: undefined }),
    event('session.execution.interrupted', 'root', { reason: 'user', spawnedTaskRunning: 'yes' }),
  ]) {
    const check = started();
    check(event('session.execution.started'), 'busy');
    check(ending, 'error');
  }
});

test('switching to a running session keeps showing Needs input while a wait is unresolved', () => {
  const check = started();
  check(event('session.execution.started'), 'busy');
  check(asked('per_1'), 'needs-input');
  check(current('root', 'running'), 'needs-input');
  check(replied('per_1'), 'busy');
});

test('OpenCode waits resolve by ID, so answering one of several does not return to Busy early', () => {
  const check = started();
  check(event('session.execution.started'), 'busy');
  check(asked('per_1'), 'needs-input');
  check(event('form.created', 'root', { formID: 'frm_1' }), 'needs-input');
  check(asked('per_2'), 'needs-input');
  check(replied('per_unknown'), 'needs-input');
  check(replied('per_1'), 'needs-input');
  check(event('form.replied', 'root', { formID: 'frm_1' }), 'needs-input');
  check(event('form.created', 'root', { formID: 'frm_2' }), 'needs-input');
  check(event('form.cancelled', 'root', { formID: 'frm_2' }), 'needs-input');
  check(replied('per_2'), 'busy');
});

test("an ended execution clears that session's unanswered permissions and keeps other sessions' waits", () => {
  const check = started();
  check(event('session.execution.started'), 'busy');
  check(asked('per_root'), 'needs-input');
  check(asked('per_child', 'child'), 'needs-input');
  check(event('session.execution.interrupted', 'root', { reason: 'user' }), 'ready');
  check(event('session.execution.started'), 'needs-input');
  check(replied('per_child', 'child'), 'busy');
  check(asked('per_child', 'child'), 'needs-input');
  check(event('session.execution.succeeded', 'child'), 'busy');
});

test("a descendant session's success does not end the turn", () => {
  const check = started();
  check(event('session.execution.started'), 'busy');
  check(event('session.execution.started', 'child'), 'busy');
  check(event('session.execution.succeeded', 'child', { spawnedTaskRunning: false }), 'busy');
  check(event('session.execution.succeeded'), 'done');
});

test('the session ID follows the current session and is absent on the home route', () => {
  const check = started(current(null));
  assert.equal(check.session(), undefined);
  check(current('first', 'idle'), 'ready');
  assert.equal(check.session(), 'first');
  check(current('second', 'running'), 'busy');
  assert.equal(check.session(), 'second');
  check(current(null), 'ready');
  assert.equal(check.session(), undefined);
});

test('without a cli.json, the launch keeps its command and lists only the Status Reporter as a plugin', async () => {
  const directory = await mkdtemp(resolve('work/opencode-config-'));
  const previous = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = directory;
  try {
    const command = { command: 'opencode', args: ['--model', 'provider/model', '--', 'literal'] };
    const prepared = await openCodeStatusAdapter.prepare({ command, directory, resourceDirectory: directory });
    assert.deepEqual(prepared.command, command);
    const content = prepared.environment?.OPENCODE_CLI_CONFIG_CONTENT;
    assert.ok(content, 'the launch environment carries the plugin configuration');
    const configuration = JSON.parse(content);
    assert.deepEqual(Object.keys(configuration), ['plugins']);
    assert.equal(configuration.plugins.length, 1);
    const [reporter] = configuration.plugins;
    assert.ok(isAbsolute(reporter), reporter);
    await access(join(reporter, 'tui.js'));
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
