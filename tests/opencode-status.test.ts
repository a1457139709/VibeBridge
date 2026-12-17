import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { Payload } from '../app/main/agent-status/adapter';
import { openCodeStatusAdapter } from '../app/main/agent-status/opencode/status';
import { ProcessingStatus } from '../app/main/runs/processing-status';
import type { ProcessingState } from '../app/shared/processing-status';
import { observe } from './support/interpreter';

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

function showingRoot(first: Payload = current('root', 'idle')) {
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
    const accept = observe(openCodeStatusAdapter);
    assert.equal(facts.map(fact => accept(fact)).at(-1), expected, JSON.stringify(facts));
  }
});

test('a root success or user interrupt stays Busy while a Spawned Task runs', () => {
  for (const [ending, withoutSpawnedTask] of [
    [reportedFact('session.execution.succeeded'), 'done'],
    [reportedFact('session.execution.interrupted', 'root', { reason: 'user' }), 'ready'],
  ] as const) {
    const check = showingRoot();
    check(reportedFact('session.execution.started'), 'busy');
    check({ ...ending, hasRunningSpawnedTask: true }, 'busy');
    check(reportedFact('session.execution.started'), 'busy');
    check(ending, withoutSpawnedTask);
  }
});

test('a root success or user interrupt without a readable Spawned Task fact is Error', () => {
  for (const ending of [
    reportedFact('session.execution.succeeded', 'root', { hasRunningSpawnedTask: undefined }),
    reportedFact('session.execution.interrupted', 'root', { reason: 'user', hasRunningSpawnedTask: 'yes' }),
  ]) {
    const check = showingRoot();
    check(reportedFact('session.execution.started'), 'busy');
    check(ending, 'error');
  }
});

test('the current session turning running keeps Needs input while a wait is unresolved', () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(asked('per_1'), 'needs-input');
  check(current('root', 'running'), 'needs-input');
  check(replied('per_1'), 'busy');
});

test('OpenCode waits resolve by ID, so answering one of several does not return to Busy early', () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(asked('per_1'), 'needs-input');
  check(reportedFact('form.created', 'root', { waitID: 'frm_1' }), 'needs-input');
  check(asked('per_2'), 'needs-input');
  check(replied('per_unknown'), 'needs-input');
  check(replied('per_1'), 'needs-input');
  check(reportedFact('form.replied', 'root', { waitID: 'frm_1' }), 'needs-input');
  check(reportedFact('form.created', 'root', { waitID: 'frm_2' }), 'needs-input');
  check(reportedFact('form.cancelled', 'root', { waitID: 'frm_2' }), 'needs-input');
  check(replied('per_2'), 'busy');
});

test("an ended execution clears that session's unanswered permissions and keeps other sessions' waits", () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(asked('per_root'), 'needs-input');
  check(asked('per_child', 'child'), 'needs-input');
  check(reportedFact('session.execution.interrupted', 'root', { reason: 'user' }), 'ready');
  check(reportedFact('session.execution.started'), 'needs-input');
  check(replied('per_child', 'child'), 'busy');
  check(asked('per_child', 'child'), 'needs-input');
  check(reportedFact('session.execution.succeeded', 'child'), 'busy');
});

test('a failed execution shows Error and leaves no wait behind', () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(asked('per_root'), 'needs-input');
  check(reportedFact('session.execution.failed'), 'error');
  check(reportedFact('session.execution.started'), 'busy');
});

test("a descendant session's success does not end the turn", () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(reportedFact('session.execution.started', 'child'), 'busy');
  check(reportedFact('session.execution.succeeded', 'child', { hasRunningSpawnedTask: false }), 'busy');
  check(reportedFact('session.execution.succeeded'), 'done');
});

test("a descendant session's user interrupt does not end the turn and clears that session's permissions", () => {
  const check = showingRoot();
  check(reportedFact('session.execution.started'), 'busy');
  check(reportedFact('session.execution.started', 'child'), 'busy');
  check(asked('per_child', 'child'), 'needs-input');
  check(
    reportedFact('session.execution.interrupted', 'child', { reason: 'user', hasRunningSpawnedTask: false }),
    'busy',
  );
  check(reportedFact('session.execution.succeeded'), 'done');
});

test('the session ID follows the current session and is absent on the home route', () => {
  const check = showingRoot(current(null));
  assert.equal(check.session(), undefined);
  check(current('first', 'idle'), 'ready');
  assert.equal(check.session(), 'first');
  check(current('second', 'running'), 'busy');
  assert.equal(check.session(), 'second');
  check(current(null), 'ready');
  assert.equal(check.session(), undefined);
});

test("switching the current session shows the new session's status and session ID", () => {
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
    const accept = observe(openCodeStatusAdapter);
    assert.deepEqual(
      [facts.map(fact => accept(fact)).at(-1), accept.session()],
      [state, session],
      JSON.stringify(facts),
    );
  }
});

interface UserConfiguration {
  cliJson?: string;
  variable?: string;
}

async function withConfigDirectory<T>(run: (directory: string) => Promise<T>) {
  const directory = await mkdtemp(resolve('work/opencode-config-'));
  const previous = { dir: process.env.OPENCODE_CONFIG_DIR, content: process.env.OPENCODE_CLI_CONFIG_CONTENT };
  process.env.OPENCODE_CONFIG_DIR = directory;
  try {
    return await run(directory);
  } finally {
    for (const [key, value] of [
      ['OPENCODE_CONFIG_DIR', previous.dir],
      ['OPENCODE_CLI_CONFIG_CONTENT', previous.content],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
}

const launch = { command: 'opencode', args: ['--model', 'provider/model', '--', 'literal'] };

function prepareWith<T>({ cliJson, variable }: UserConfiguration, prepare: (directory: string) => Promise<T>) {
  return withConfigDirectory(async directory => {
    if (cliJson !== undefined) await writeFile(join(directory, 'cli.json'), cliJson);
    if (variable === undefined) delete process.env.OPENCODE_CLI_CONFIG_CONTENT;
    else process.env.OPENCODE_CLI_CONFIG_CONTENT = variable;
    const before = await readdir(directory);
    const prepared = await prepare(directory);
    assert.deepEqual(await readdir(directory), before, 'no file is written');
    assert.equal(
      cliJson === undefined ? undefined : await readFile(join(directory, 'cli.json'), 'utf8'),
      cliJson,
      'cli.json is unchanged',
    );
    return prepared;
  });
}

async function configurationBeforeReporter(user: UserConfiguration) {
  const prepared = await prepareWith(user, directory =>
    openCodeStatusAdapter.addStatusReporter({ command: launch, directory, resourceDirectory: directory }),
  );
  assert.deepEqual(prepared.command, launch);
  const content = prepared.extraEnvironment?.OPENCODE_CLI_CONFIG_CONTENT;
  assert.ok(content, 'the launch environment carries the plugin configuration');
  const configuration = JSON.parse(content);
  const reporter = configuration.plugins.at(-1);
  assert.ok(isAbsolute(reporter), reporter);
  await access(join(reporter, 'tui.js'));
  return { ...configuration, plugins: configuration.plugins.slice(0, -1) };
}

async function fallbackLaunch(user: UserConfiguration) {
  return prepareWith(user, async directory => {
    const processing = new ProcessingStatus(() => {}, directory, { opencode: openCodeStatusAdapter });
    try {
      return await processing.observeRunAndPrepareLaunch('fallback', {
        panelType: 'opencode',
        command: launch,
        directory,
      });
    } finally {
      await processing.close();
    }
  });
}

const originalLaunch = { command: launch, extraEnvironment: {} };

test('without a cli.json, the launch keeps its command and lists only the Status Reporter as a plugin', async () => {
  assert.deepEqual(await configurationBeforeReporter({}), { plugins: [] });
});

test("the user's cli.json plugins stay in order, with comments, relative paths and directives, before the Status Reporter", async () => {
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
  assert.deepEqual(await configurationBeforeReporter({ cliJson }), {
    plugins: [
      './local-plugin',
      '../shared/plugin',
      { package: '@acme/opencode-plugin', options: { level: 2 } },
      '-*',
      'acme.audit',
    ],
  });
});

test("the user's own variable keeps its other keys and supplies the existing plugins instead of cli.json", async () => {
  const cliJson = '{ "plugins": ["/from/cli-json"] }';
  assert.deepEqual(
    await configurationBeforeReporter({
      cliJson,
      variable: '{ "theme": "dark", "tabs": { "limit": 3 }, "plugins": ["./from-variable", "-*"], // mine\n }',
    }),
    { theme: 'dark', tabs: { limit: 3 }, plugins: ['./from-variable', '-*'] },
  );
});

test('a user variable without plugins keeps its keys and takes the existing plugins from cli.json', async () => {
  assert.deepEqual(
    await configurationBeforeReporter({
      cliJson: '{ "plugins": ["/from/cli-json"] }',
      variable: '{ "theme": "dark" }',
    }),
    { theme: 'dark', plugins: ['/from/cli-json'] },
  );
});

test('an unreadable or invalid plugin configuration launches the original command without the variable', async () => {
  for (const user of [
    { cliJson: '{ "plugins": [' },
    { cliJson: '[]' },
    { cliJson: '{ "plugins": "./not-a-list" }' },
    { variable: '{ "plugins": [' },
    { variable: '{ "plugins": {} }' },
  ]) {
    assert.deepEqual(await fallbackLaunch(user), originalLaunch, JSON.stringify(user));
  }
});

test('a plugin configuration longer than an environment variable safely holds launches the original command', async () => {
  const plugins = Array.from({ length: 2_000 }, (_, index) => `/plugins/user-plugin-${index}`);
  assert.deepEqual(await fallbackLaunch({ cliJson: JSON.stringify({ plugins }) }), originalLaunch);
  assert.deepEqual(await configurationBeforeReporter({ cliJson: JSON.stringify({ plugins: plugins.slice(0, 200) }) }), {
    plugins: plugins.slice(0, 200),
  });
});

test('a cli.json that exists but cannot be read launches the original command without the variable', async () => {
  await withConfigDirectory(async directory => {
    await mkdir(join(directory, 'cli.json'));
    delete process.env.OPENCODE_CLI_CONFIG_CONTENT;
    const processing = new ProcessingStatus(() => {}, directory, { opencode: openCodeStatusAdapter });
    try {
      assert.deepEqual(
        await processing.observeRunAndPrepareLaunch('unreadable', {
          panelType: 'opencode',
          command: launch,
          directory,
        }),
        originalLaunch,
      );
    } finally {
      await processing.close();
    }
  });
});

test('without OPENCODE_CONFIG_DIR, cli.json is read from the opencode directory under XDG_CONFIG_HOME', async () => {
  await withConfigDirectory(async directory => {
    const previous = process.env.XDG_CONFIG_HOME;
    process.env.OPENCODE_CONFIG_DIR = '';
    process.env.XDG_CONFIG_HOME = directory;
    delete process.env.OPENCODE_CLI_CONFIG_CONTENT;
    try {
      await mkdir(join(directory, 'opencode'));
      await writeFile(join(directory, 'opencode', 'cli.json'), '{ "plugins": ["./xdg-plugin"] }');
      const prepared = await openCodeStatusAdapter.addStatusReporter({
        command: launch,
        directory,
        resourceDirectory: directory,
      });
      const { plugins } = JSON.parse(prepared.extraEnvironment?.OPENCODE_CLI_CONFIG_CONTENT ?? '{}');
      assert.deepEqual(plugins.slice(0, -1), ['./xdg-plugin']);
    } finally {
      if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = previous;
    }
  });
});
