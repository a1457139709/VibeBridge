import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ProcessingState } from '../processing-state';
import { testDirectory } from '../../../../tests/support/directory';
import { observeRun, prepareLaunch, type Payload } from './support/observation';
import { withIsolatedOpenCodeConfiguration } from './support/opencode-configuration';

const current = (currentSessionID: string | null, status?: string) => ({
  type: 'session.current',
  currentSessionID,
  status,
});
const reportedFact = (type: string, sessionID = 'root', fields: Payload = {}) => ({
  type,
  sessionID,
  currentSessionID: 'root',
  hasRunningSpawnedTask: false,
  ...fields,
});
const asked = (waitID: string, sessionID = 'root') => reportedFact('permission.asked', sessionID, { waitID });
const replied = (waitID: string, sessionID = 'root') => reportedFact('permission.replied', sessionID, { waitID });

async function showingRoot(t: TestContext, first: Payload = current('root', 'idle')) {
  const accept = await observeRun(t, 'opencode');
  await accept(first);
  const check = async (payload: Payload, expected: ProcessingState) =>
    assert.equal(await accept(payload), expected, JSON.stringify(payload));
  return Object.assign(check, { session: accept.session });
}

test('OpenCode maps each native fact of the current session to its processing state', async t => {
  for (const [facts, expected] of [
    [[current(null)], 'ready'],
    [[current('root', 'idle')], 'ready'],
    [[current('root', 'running')], 'busy'],
    [[reportedFact('session.execution.started')], 'busy'],
    [[reportedFact('session.execution.started'), asked('per_1')], 'needs-input'],
    [
      [reportedFact('session.execution.started'), reportedFact('form.created', 'root', { waitID: 'frm_1' })],
      'needs-input',
    ],
    [[reportedFact('session.execution.started'), asked('per_1'), replied('per_1')], 'busy'],
    [[reportedFact('session.execution.started'), reportedFact('session.execution.succeeded')], 'done'],
    [
      [
        reportedFact('session.execution.started'),
        reportedFact('session.execution.interrupted', 'root', { reason: 'user' }),
      ],
      'ready',
    ],
    [
      [
        reportedFact('session.execution.started'),
        reportedFact('session.execution.interrupted', 'root', { reason: 'shutdown' }),
      ],
      'error',
    ],
    [
      [
        reportedFact('session.execution.started'),
        reportedFact('session.execution.interrupted', 'root', { reason: 'superseded' }),
      ],
      'error',
    ],
    [
      [
        reportedFact('session.execution.started'),
        reportedFact('session.execution.interrupted', 'root', { reason: 'inactivity' }),
      ],
      'error',
    ],
    [[reportedFact('session.execution.started'), reportedFact('session.execution.interrupted', 'root', {})], 'error'],
    [[reportedFact('session.execution.started'), reportedFact('session.execution.failed')], 'error'],
    [[reportedFact('session.execution.started'), reportedFact('session.unrecognized')], 'error'],
    [[reportedFact('session.execution.started'), { observation: 'lost' }], 'error'],
    [[reportedFact('session.execution.started'), current('other', 'unknown')], 'error'],
  ] as const) {
    const accept = await observeRun(t, 'opencode');
    assert.equal(await accept.reportAll(facts), expected, JSON.stringify(facts));
  }
});

test('a root success or user interrupt stays Busy while a Spawned Task runs', async t => {
  for (const [ending, withoutSpawnedTask] of [
    [reportedFact('session.execution.succeeded'), 'done'],
    [reportedFact('session.execution.interrupted', 'root', { reason: 'user' }), 'ready'],
  ] as const) {
    const check = await showingRoot(t);
    await check(reportedFact('session.execution.started'), 'busy');
    await check({ ...ending, hasRunningSpawnedTask: true }, 'busy');
    await check(reportedFact('session.execution.started'), 'busy');
    await check(ending, withoutSpawnedTask);
  }
});

test('a root success or user interrupt without a readable Spawned Task fact is Error', async t => {
  for (const ending of [
    reportedFact('session.execution.succeeded', 'root', { hasRunningSpawnedTask: undefined }),
    reportedFact('session.execution.interrupted', 'root', { reason: 'user', hasRunningSpawnedTask: 'yes' }),
  ]) {
    const check = await showingRoot(t);
    await check(reportedFact('session.execution.started'), 'busy');
    await check(ending, 'error');
  }
});

test('the current session turning running keeps Needs input while a wait is unresolved', async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(asked('per_1'), 'needs-input');
  await check(current('root', 'running'), 'needs-input');
  await check(replied('per_1'), 'busy');
});

test('OpenCode waits resolve by ID, so answering one of several does not return to Busy early', async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(asked('per_1'), 'needs-input');
  await check(reportedFact('form.created', 'root', { waitID: 'frm_1' }), 'needs-input');
  await check(asked('per_2'), 'needs-input');
  await check(replied('per_unknown'), 'needs-input');
  await check(replied('per_1'), 'needs-input');
  await check(reportedFact('form.replied', 'root', { waitID: 'frm_1' }), 'needs-input');
  await check(reportedFact('form.created', 'root', { waitID: 'frm_2' }), 'needs-input');
  await check(reportedFact('form.cancelled', 'root', { waitID: 'frm_2' }), 'needs-input');
  await check(replied('per_2'), 'busy');
});

test("an ended execution clears that session's unanswered permissions and keeps other sessions' waits", async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(asked('per_root'), 'needs-input');
  await check(asked('per_child', 'child'), 'needs-input');
  await check(reportedFact('session.execution.interrupted', 'root', { reason: 'user' }), 'ready');
  await check(reportedFact('session.execution.started'), 'needs-input');
  await check(replied('per_child', 'child'), 'busy');
  await check(asked('per_child', 'child'), 'needs-input');
  await check(reportedFact('session.execution.succeeded', 'child'), 'busy');
});

test('a failed execution shows Error and leaves no wait behind', async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(asked('per_root'), 'needs-input');
  await check(reportedFact('session.execution.failed'), 'error');
  await check(reportedFact('session.execution.started'), 'busy');
});

test("a descendant session's success does not end the turn", async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(reportedFact('session.execution.started', 'child'), 'busy');
  await check(reportedFact('session.execution.succeeded', 'child', { hasRunningSpawnedTask: false }), 'busy');
  await check(reportedFact('session.execution.succeeded'), 'done');
});

test("a descendant session's user interrupt does not end the turn and clears that session's permissions", async t => {
  const check = await showingRoot(t);
  await check(reportedFact('session.execution.started'), 'busy');
  await check(reportedFact('session.execution.started', 'child'), 'busy');
  await check(asked('per_child', 'child'), 'needs-input');
  await check(
    reportedFact('session.execution.interrupted', 'child', { reason: 'user', hasRunningSpawnedTask: false }),
    'busy',
  );
  await check(reportedFact('session.execution.succeeded'), 'done');
});

test('the session ID follows the current session and is absent on the home route', async t => {
  const check = await showingRoot(t, current(null));
  assert.equal(check.session(), undefined);
  await check(current('first', 'idle'), 'ready');
  assert.equal(check.session(), 'first');
  await check(current('second', 'running'), 'busy');
  assert.equal(check.session(), 'second');
  await check(current(null), 'ready');
  assert.equal(check.session(), undefined);
});

test("switching the current session shows the new session's status and session ID", async t => {
  for (const [facts, state, session] of [
    [[current('first', 'running'), current('second', 'idle')], 'ready', 'second'],
    [[current('first', 'idle'), current('second', 'running')], 'busy', 'second'],
    [[current('first', 'running'), asked('per_1', 'first'), current('second', 'running')], 'busy', 'second'],
    [[current('first', 'running'), asked('per_1', 'first'), current(null)], 'ready', undefined],
    [
      [current('first', 'running'), asked('per_1', 'first'), current('second', 'idle'), current('first', 'running')],
      'busy',
      'first',
    ],
    [[current('first', 'running'), asked('per_1', 'first'), current('first', 'running')], 'needs-input', 'first'],
  ] as const) {
    const accept = await observeRun(t, 'opencode');
    assert.deepEqual([await accept.reportAll(facts), accept.session()], [state, session], JSON.stringify(facts));
  }
});

interface UserConfiguration {
  cliJson?: string;
  variable?: string;
}

async function withConfigDirectory<T>(t: TestContext, run: (directory: string) => Promise<T>) {
  const directory = await testDirectory(t, 'opencode-config');
  return withIsolatedOpenCodeConfiguration(directory, () => run(directory));
}

const launch = { command: 'opencode', args: ['--model', 'provider/model', '--', 'literal'] };

const prepareOpenCodeLaunch = (t: TestContext, directory: string) =>
  prepareLaunch(t, { panelType: 'opencode', command: launch, directory, resourceDirectory: directory });

function prepareWith(t: TestContext, { cliJson, variable }: UserConfiguration) {
  return withConfigDirectory(t, async directory => {
    if (cliJson !== undefined) await writeFile(join(directory, 'cli.json'), cliJson);
    if (variable !== undefined) process.env.OPENCODE_CLI_CONFIG_CONTENT = variable;
    const before = await readdir(directory);
    const prepared = await prepareOpenCodeLaunch(t, directory);
    assert.deepEqual(await readdir(directory), before, 'no file is written');
    assert.equal(
      cliJson === undefined ? undefined : await readFile(join(directory, 'cli.json'), 'utf8'),
      cliJson,
      'cli.json is unchanged',
    );
    return prepared;
  });
}

async function configurationBeforeReporter(t: TestContext, user: UserConfiguration) {
  const prepared = await prepareWith(t, user);
  assert.deepEqual(prepared.command, launch);
  const content = prepared.extraEnvironment.OPENCODE_CLI_CONFIG_CONTENT;
  assert.ok(content, 'the launch environment carries the plugin configuration');
  const configuration = JSON.parse(content);
  const reporter = configuration.plugins.at(-1);
  assert.ok(isAbsolute(reporter), reporter);
  await access(join(reporter, 'tui.js'));
  return { ...configuration, plugins: configuration.plugins.slice(0, -1) };
}

async function assertOriginalLaunch(
  prepared: ReturnType<typeof prepareLaunch>,
  message = 'the original command launches',
) {
  const { command, extraEnvironment } = await prepared;
  assert.deepEqual({ command, extraEnvironment }, { command: launch, extraEnvironment: {} }, message);
}

test('without a cli.json, the launch keeps its command and lists only the Status Reporter as a plugin', async t => {
  assert.deepEqual(await configurationBeforeReporter(t, {}), { plugins: [] });
});

test("the user's cli.json plugins stay in order, with comments, relative paths and directives, before the Status Reporter", async t => {
  const cliJson = `{
  // the user's own plugins
  "theme": "dark",
  "plugins": [
    "./local-plugin",
    "../shared/plugin",
    { "package": "@acme/opencode-plugin", "options": { "level": 2 } },
    "-*", /* disable the builtins */
    "acme.audit",
  ],
}`;
  assert.deepEqual(await configurationBeforeReporter(t, { cliJson }), {
    plugins: [
      './local-plugin',
      '../shared/plugin',
      { package: '@acme/opencode-plugin', options: { level: 2 } },
      '-*',
      'acme.audit',
    ],
  });
});

test("the user's own variable keeps its other keys and supplies the existing plugins instead of cli.json", async t => {
  const cliJson = '{ "plugins": ["/from/cli-json"] }';
  assert.deepEqual(
    await configurationBeforeReporter(t, {
      cliJson,
      variable: '{ "theme": "dark", "tabs": { "limit": 3 }, "plugins": ["./from-variable", "-*"], // mine\n }',
    }),
    { theme: 'dark', tabs: { limit: 3 }, plugins: ['./from-variable', '-*'] },
  );
});

test('a user variable without plugins keeps its keys and takes the existing plugins from cli.json', async t => {
  assert.deepEqual(
    await configurationBeforeReporter(t, {
      cliJson: '{ "plugins": ["/from/cli-json"] }',
      variable: '{ "theme": "dark" }',
    }),
    { theme: 'dark', plugins: ['/from/cli-json'] },
  );
});

test('an unreadable or invalid plugin configuration launches the original command without the variable', async t => {
  for (const user of [
    { cliJson: '{ "plugins": [' },
    { cliJson: '[]' },
    { cliJson: '{ "plugins": "./not-a-list" }' },
    { variable: '{ "plugins": [' },
    { variable: '{ "plugins": {} }' },
  ]) {
    await assertOriginalLaunch(prepareWith(t, user), JSON.stringify(user));
  }
});

test('a plugin configuration longer than an environment variable safely holds launches the original command', async t => {
  const plugins = Array.from({ length: 2_000 }, (_, index) => `/plugins/user-plugin-${index}`);
  await assertOriginalLaunch(prepareWith(t, { cliJson: JSON.stringify({ plugins }) }));
  assert.deepEqual(
    await configurationBeforeReporter(t, { cliJson: JSON.stringify({ plugins: plugins.slice(0, 200) }) }),
    {
      plugins: plugins.slice(0, 200),
    },
  );
});

test('a cli.json that exists but cannot be read launches the original command without the variable', async t => {
  await withConfigDirectory(t, async directory => {
    await mkdir(join(directory, 'cli.json'));
    await assertOriginalLaunch(prepareOpenCodeLaunch(t, directory));
  });
});

test('without OPENCODE_CONFIG_DIR, cli.json is read from the opencode directory under XDG_CONFIG_HOME', async t => {
  await withConfigDirectory(t, async directory => {
    const previous = process.env.XDG_CONFIG_HOME;
    process.env.OPENCODE_CONFIG_DIR = '';
    process.env.XDG_CONFIG_HOME = directory;
    try {
      await mkdir(join(directory, 'opencode'));
      await writeFile(join(directory, 'opencode', 'cli.json'), '{ "plugins": ["./xdg-plugin"] }');
      const prepared = await prepareOpenCodeLaunch(t, directory);
      const { plugins } = JSON.parse(prepared.extraEnvironment.OPENCODE_CLI_CONFIG_CONTENT ?? '{}');
      assert.deepEqual(plugins.slice(0, -1), ['./xdg-plugin']);
    } finally {
      if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = previous;
    }
  });
});
