import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ReportingContext } from '../app/packages/agent-status/contract';
import { installAntigravityPlugin } from '../scripts/antigravity-plugin.mjs';
import { fixture } from './support/cli-double';

async function capturingEndpoint() {
  const bodies: unknown[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      bodies.push(JSON.parse(body));
      response.writeHead(204).end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The capturing endpoint has no port');
  const { port } = address;
  return {
    context: { url: `http://127.0.0.1:${port}/events`, runId: 'run', agent: 'antigravity', token: 'token' },
    bodies,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

interface HookRun {
  command: string;
  input: string | Buffer;
  context: ReportingContext | undefined;
  cwd?: string;
}

function runHook({ command, input, context, cwd }: HookRun) {
  const { VIBEBRIDGE_STATUS_CONTEXT: inheritedContext, ...inherited } = process.env;
  const env = context ? { ...inherited, VIBEBRIDGE_STATUS_CONTEXT: JSON.stringify(context) } : inherited;
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], { env, cwd });
    let output = '';
    child.stdout.on('data', data => (output += data));
    child.stderr.on('data', data => (output += data));
    child.once('error', reject);
    child.once('close', code => resolve({ code, output }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const reporterHook = (event: string) =>
  `ELECTRON_RUN_AS_NODE=1 '${process.execPath}' '${join(__dirname, 'antigravity-reporter.cjs')}' '${event}'`;

const hookInput = (fields: Record<string, unknown>) =>
  JSON.stringify({
    conversationId: 'conversation',
    rootConversationId: 'conversation',
    workspacePaths: ['/project'],
    transcriptPath: '/private/transcript.jsonl',
    artifactDirectoryPath: '/private/artifacts',
    modelName: 'model',
    lastUserInput: 'private prompt',
    cwd: '/project',
    ...fields,
  });

async function installed() {
  const directory = await mkdtemp(resolve("work/antigravity-plugin-'$-"));
  const plugins = join(directory, 'plugins');
  await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: __dirname });
  return { directory, plugins, plugin: join(plugins, 'vibebridge-status-reporter') };
}

test('the Antigravity reporter forwards the hook event and selected fields, never the conversation or tool content', async t => {
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const cases = [
    ['SessionStart', { hookEventName: 'SessionStart' }, { event: 'SessionStart' }],
    [
      'PreInvocation',
      { hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1 },
      { event: 'PreInvocation' },
    ],
    [
      'PostToolUse',
      {
        hookEventName: 'PostToolUse',
        stepIdx: 3,
        toolCall: { id: 'call', name: 'run_command', args: { CommandLine: 'cat secret' } },
        error: 'private failure',
      },
      { event: 'PostToolUse', toolCallId: 'call', toolName: 'run_command' },
    ],
    [
      'Stop',
      { hookEventName: 'Stop', fullyIdle: false, terminationReason: 'NO_TOOL_CALL', error: 'private', executionNum: 1 },
      { event: 'Stop', fullyIdle: false, terminationReason: 'NO_TOOL_CALL' },
    ],
  ] as const;
  for (const [event, fields, forwarded] of cases) {
    const result = await runHook({
      command: reporterHook(event),
      input: hookInput(fields),
      context: endpoint.context,
    });
    assert.deepEqual(result, { code: 0, output: '' }, event);
    assert.deepEqual(
      endpoint.bodies.pop(),
      {
        runId: 'run',
        agent: 'antigravity',
        token: 'token',
        payload: { conversationId: 'conversation', rootConversationId: 'conversation', ...forwarded },
      },
      event,
    );
  }
});

test('the Antigravity reporter reports lost observation for invalid or oversized input and still exits 0', async t => {
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const command = reporterHook('Stop');
  for (const input of ['{', '[]', Buffer.alloc(9 * 1024 * 1024, ' ')]) {
    const result = await runHook({ command, input, context: endpoint.context });
    assert.deepEqual(result, { code: 0, output: '' });
    assert.deepEqual(endpoint.bodies.pop(), {
      runId: 'run',
      agent: 'antigravity',
      token: 'token',
      payload: { observation: 'lost' },
    });
  }
  const unreachable = await runHook({
    command,
    input: hookInput({}),
    context: { ...endpoint.context, url: 'http://127.0.0.1:9/events' },
  });
  assert.deepEqual(unreachable, { code: 0, output: '' });
});

test('the installed Antigravity plugin registers its hooks under its own name, each running the report script', async t => {
  const { directory, plugin } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.deepEqual((await readdir(plugin)).sort(), ['hooks.json', 'plugin.json', 'report']);
  assert.deepEqual(JSON.parse(await readFile(join(plugin, 'plugin.json'), 'utf8')), {
    name: 'vibebridge-status-reporter',
  });
  assert.equal((await stat(join(plugin, 'report'))).mode & 0o111, 0o111);
  const groups = JSON.parse(await readFile(join(plugin, 'hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(groups), ['vibebridge-status-reporter']);
  const hooks = groups['vibebridge-status-reporter'];
  assert.deepEqual(hooks, {
    SessionStart: [{ type: 'command', command: './report SessionStart', timeout: 3 }],
    PreInvocation: [{ type: 'command', command: './report PreInvocation', timeout: 3 }],
    PreToolUse: [
      { matcher: '^ask_question$', hooks: [{ type: 'command', command: './report PreToolUse', timeout: 3 }] },
    ],
    PostToolUse: [{ matcher: '', hooks: [{ type: 'command', command: './report PostToolUse', timeout: 3 }] }],
    Stop: [{ type: 'command', command: './report Stop', timeout: 3 }],
  });
});

test("the installed plugin's report script runs the current app's reporter only inside a workbench launch", async t => {
  const { directory, plugin } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const input = hookInput({ hookEventName: 'PreInvocation' });
  const outside = await runHook({ command: './report PreInvocation', input, context: undefined, cwd: plugin });
  assert.deepEqual(outside, { code: 0, output: '{}' });
  assert.deepEqual(endpoint.bodies, []);
  const inside = await runHook({ command: './report PreInvocation', input, context: endpoint.context, cwd: plugin });
  assert.deepEqual(inside, { code: 0, output: '{}' });
  assert.deepEqual(endpoint.bodies, [
    {
      runId: 'run',
      agent: 'antigravity',
      token: 'token',
      payload: { event: 'PreInvocation', conversationId: 'conversation', rootConversationId: 'conversation' },
    },
  ]);
});

test("the installed plugin's report script lets ask_question proceed inside and outside a workbench launch", async t => {
  const { directory, plugin } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const input = hookInput({
    hookEventName: 'PreToolUse',
    toolCall: { id: 'question', name: 'ask_question', args: {} },
  });
  const allow = { code: 0, output: '{"decision":"allow"}' };
  for (const context of [undefined, endpoint.context])
    assert.deepEqual(await runHook({ command: './report PreToolUse', input, context, cwd: plugin }), allow);
});

test("the installed plugin's report script answers {} when the app it was installed from has moved", async t => {
  const directory = await mkdtemp(resolve("work/antigravity-plugin-'$-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const moved = join(directory, 'moved');
  const locations = [
    { electron: join(moved, 'Electron'), reporters: moved },
    { electron: process.execPath, reporters: moved },
  ];
  for (const location of locations) {
    const plugin = await installAntigravityPlugin({ plugins: join(directory, 'plugins'), ...location });
    const result = await runHook({
      command: './report PreInvocation',
      input: hookInput({ hookEventName: 'PreInvocation' }),
      context: endpoint.context,
      cwd: plugin,
    });
    assert.deepEqual(result, { code: 0, output: '{}' }, location.electron);
  }
  assert.deepEqual(endpoint.bodies, []);
});

test('installing the Antigravity plugin replaces its earlier folder and leaves other plugins and config alone', async t => {
  const directory = await mkdtemp(resolve("work/antigravity-plugin-'$-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plugins = join(directory, 'config', 'plugins');
  const earlier = join(plugins, 'vibebridge-status-reporter');
  const other = join(plugins, 'other-plugin');
  await mkdir(earlier, { recursive: true });
  await mkdir(other);
  await writeFile(join(earlier, 'stale'), 'left from an earlier install');
  await writeFile(join(earlier, 'hooks.json'), '{"stale":{}}');
  await writeFile(join(other, 'hooks.json'), '{"other":{}}');
  await writeFile(
    join(directory, 'config', 'config.json'),
    '{"plugins":{"vibebridge-status-reporter":{"enabled":false}}}',
  );
  await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: __dirname });
  assert.deepEqual((await readdir(earlier)).sort(), ['hooks.json', 'plugin.json', 'report']);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(earlier, 'hooks.json'), 'utf8'))), [
    'vibebridge-status-reporter',
  ]);
  assert.deepEqual(await readdir(other), ['hooks.json']);
  assert.equal(await readFile(join(other, 'hooks.json'), 'utf8'), '{"other":{}}');
  assert.equal(
    await readFile(join(directory, 'config', 'config.json'), 'utf8'),
    '{"plugins":{"vibebridge-status-reporter":{"enabled":false}}}',
  );
  assert.deepEqual((await readdir(plugins)).sort(), ['other-plugin', 'vibebridge-status-reporter']);
});

test('Antigravity runs the installed plugin and its hooks drive the panel through a turn with a background command', async t => {
  const { directory, plugins } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const f = await fixture('antigravity', ['--plugins', plugins]);
  t.after(f.close);
  const {
    launches: [{ run }],
  } = await f.create();
  assert.equal(f.state(run.id), 'error', 'Antigravity sends no hook before the first prompt');
  await f.send(run.id, undefined, { prompt: 'Fix the parser' });
  assert.equal(f.state(run.id), 'busy');
  await f.send(run.id, { toolCall: { id: 'call', name: 'run_command', args: {} } }, { hook: 'PostToolUse' });
  assert.equal(f.state(run.id), 'busy');
  await f.send(run.id, { fullyIdle: false, terminationReason: 'NO_TOOL_CALL' }, { hook: 'Stop' });
  assert.equal(f.state(run.id), 'busy');
  await f.send(run.id, { invocationNum: 1, initialNumSteps: 4 }, { hook: 'PreInvocation' });
  await f.send(run.id, { fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, { hook: 'Stop' });
  assert.equal(f.state(run.id), 'done');
});

test('an installed Antigravity plugin shows a question to the user as waiting for input until it is answered', async t => {
  const { directory, plugins } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const f = await fixture('antigravity', ['--plugins', plugins]);
  t.after(f.close);
  const {
    launches: [{ run }],
  } = await f.create();
  await f.send(run.id, undefined, { prompt: 'Fix the parser' });
  assert.equal(f.state(run.id), 'busy');
  await f.send(
    run.id,
    { stepIdx: 3, toolCall: { id: 'command', name: 'run_command', args: {} } },
    { hook: 'PreToolUse' },
  );
  assert.equal(f.state(run.id), 'busy', 'the plugin registers no tool start other than ask_question');
  const question = { id: 'question', name: 'ask_question', args: { question: 'Which parser?' } };
  await f.send(run.id, { stepIdx: 4, toolCall: question }, { hook: 'PreToolUse' });
  assert.equal(f.state(run.id), 'needs-input');
  await f.send(run.id, { stepIdx: 4, toolCall: question }, { hook: 'PostToolUse' });
  assert.equal(f.state(run.id), 'busy');
  await f.send(run.id, { fullyIdle: true, terminationReason: 'NO_TOOL_CALL' }, { hook: 'Stop' });
  assert.equal(f.state(run.id), 'done');
});

test('Antigravity hook input the reporter cannot read, or a missing plugin, is Error while the terminal stays usable', async t => {
  const { directory, plugins } = await installed();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const reported = await fixture('antigravity', ['--plugins', plugins]);
  t.after(reported.close);
  const {
    launches: [{ run }],
  } = await reported.create();
  await reported.send(run.id, undefined, { prompt: 'Fix the parser' });
  await reported.send(run.id, undefined, { hook: 'PostToolUse', malformed: true, output: 'terminal remains usable' });
  assert.ok(reported.output(run.id).includes('terminal remains usable'));
  assert.equal(reported.state(run.id), 'error');
  const unreported = await fixture('antigravity', ['--plugins', join(directory, 'missing')]);
  t.after(unreported.close);
  const {
    launches: [{ run: silent }],
  } = await unreported.create();
  await unreported.send(silent.id, undefined, { prompt: 'Fix the parser', output: 'terminal remains usable' });
  assert.ok(unreported.output(silent.id).includes('terminal remains usable'));
  assert.equal(unreported.state(silent.id), 'error');
});
