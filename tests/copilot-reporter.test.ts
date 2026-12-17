import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { buildReporterCommand } from '../app/main/agent-status/adapter';
import type { ReportingContext } from '../app/main/agent-status/reporter';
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
    context: { url: `http://127.0.0.1:${port}/events`, runId: 'run', agent: 'copilot', token: 'token' },
    bodies,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function runReporter(event: string, input: string | Buffer, context: ReportingContext) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', buildReporterCommand('copilot-reporter.cjs', event)], {
      env: { ...process.env, VIBEBRIDGE_STATUS_CONTEXT: JSON.stringify(context) },
    });
    let output = '';
    child.stdout.on('data', data => (output += data));
    child.stderr.on('data', data => (output += data));
    child.once('error', reject);
    child.once('close', code => resolve({ code, output }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const hookInput = (fields: Record<string, unknown>) =>
  JSON.stringify({ sessionId: 'session', timestamp: 1796817969576, cwd: '/project', ...fields });

test('the Copilot reporter forwards the hook event and selected fields, never the prompt or tool content', async t => {
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  const cases = [
    [
      'sessionStart',
      { source: 'new', initialPrompt: 'private first prompt' },
      { event: 'sessionStart', sessionId: 'session', source: 'new', fromSubAgent: false },
    ],
    [
      'userPromptSubmitted',
      { prompt: 'private prompt' },
      { event: 'userPromptSubmitted', sessionId: 'session', fromSubAgent: false, systemNotification: false },
    ],
    [
      'userPromptSubmitted',
      { prompt: '<system_notification>\nShell command finished.\n</system_notification>' },
      { event: 'userPromptSubmitted', sessionId: 'session', fromSubAgent: false, systemNotification: true },
    ],
    [
      'userPromptSubmitted',
      { prompt: 'child task', agentId: 'child', agentType: 'general-purpose', parentAgentId: 'main' },
      { event: 'userPromptSubmitted', sessionId: 'session', fromSubAgent: true, systemNotification: false },
    ],
    [
      'postToolUse',
      { toolCallId: 'call', toolName: 'bash', toolArgs: { command: 'ls' }, toolResult: { textResultForLlm: 'x' } },
      { event: 'postToolUse', sessionId: 'session', fromSubAgent: false },
    ],
    [
      'notification',
      { message: 'Run command: touch a.txt', title: 'Permission needed', notification_type: 'permission_prompt' },
      { event: 'notification', sessionId: 'session', fromSubAgent: false, notification_type: 'permission_prompt' },
    ],
    [
      'errorOccurred',
      { errorContext: 'model_call', recoverable: true, error: { message: 'private', stack: 'private' } },
      { event: 'errorOccurred', sessionId: 'session', fromSubAgent: false, errorContext: 'model_call' },
    ],
  ] as const;
  for (const [event, fields, forwarded] of cases) {
    const result = await runReporter(event, hookInput(fields), endpoint.context);
    assert.deepEqual(result, { code: 0, output: '' }, event);
    assert.deepEqual(
      endpoint.bodies.pop(),
      { runId: 'run', agent: 'copilot', token: 'token', payload: forwarded },
      event,
    );
  }
});

test('the Copilot reporter reports lost observation for invalid or oversized input and still exits silently', async t => {
  const endpoint = await capturingEndpoint();
  t.after(endpoint.close);
  for (const input of ['{', '[]', Buffer.alloc(9 * 1024 * 1024, ' ')]) {
    const result = await runReporter('agentStop', input, endpoint.context);
    assert.deepEqual(result, { code: 0, output: '' });
    assert.deepEqual(endpoint.bodies.pop(), {
      runId: 'run',
      agent: 'copilot',
      token: 'token',
      payload: { observation: 'lost' },
    });
  }
  const unreachable = await runReporter('agentStop', hookInput({}), {
    ...endpoint.context,
    url: 'http://127.0.0.1:9/events',
  });
  assert.deepEqual(unreachable, { code: 0, output: '' });
});

test('Copilot loads the status plugin and its hooks drive the panel through a turn with a permission prompt', async () => {
  const f = await fixture('copilot');
  try {
    const {
      launches: [{ run }],
    } = await f.create();
    assert.equal(f.state(run.id), 'error', 'Copilot sends no hook before the first prompt');
    await f.send(run.id, undefined, { prompt: 'Fix the parser' });
    assert.equal(f.state(run.id), 'busy');
    await f.send(run.id, { notification_type: 'permission_prompt' }, { hook: 'notification' });
    assert.equal(f.state(run.id), 'needs-input');
    await f.send(run.id, { toolCallId: 'call', toolName: 'bash' }, { hook: 'postToolUse' });
    assert.equal(f.state(run.id), 'busy');
    await f.send(run.id, { stopReason: 'end_turn' }, { hook: 'agentStop' });
    assert.equal(f.state(run.id), 'done');
    assert.ok(!f.output(run.id).includes('HOOK-OUTPUT:'), 'the reporter prints nothing into the terminal');
  } finally {
    await f.close();
  }
});

test('Copilot hook input the reporter cannot read is Error while the terminal stays usable, until the next hook', async () => {
  const f = await fixture('copilot');
  try {
    const {
      launches: [{ run }],
    } = await f.create();
    await f.send(run.id, undefined, { prompt: 'Fix the parser' });
    await f.send(run.id, undefined, { hook: 'postToolUse', malformed: true, output: 'terminal remains usable' });
    assert.ok(f.output(run.id).includes('terminal remains usable'));
    assert.equal(f.state(run.id), 'error');
    await f.send(run.id, undefined, { hook: 'agentStop' });
    assert.equal(f.state(run.id), 'done');
  } finally {
    await f.close();
  }
});

test('a Copilot panel follows the foreground session past sub-agent hooks, background wake-ups and a fork', async () => {
  const f = await fixture('copilot');
  try {
    const {
      launches: [{ run }],
    } = await f.create();
    await f.send(run.id, undefined, { session: 'original', prompt: 'Fix the parser' });
    await f.send(run.id, { stopReason: 'end_turn' }, { hook: 'agentStop' });
    assert.equal(f.state(run.id), 'done');
    await f.send(run.id, { prompt: 'Explore the parser' }, { hook: 'userPromptSubmitted', subAgent: 'explore' });
    await f.send(run.id, { toolCallId: 'call', toolName: 'view' }, { hook: 'postToolUse', subAgent: 'explore' });
    assert.equal(f.state(run.id), 'done', 'sub-agent hooks leave the panel alone');
    await f.send(run.id, undefined, { notification: 'Shell completed' });
    assert.equal(f.state(run.id), 'busy', 'a background task wakes the main agent');
    await f.send(run.id, { stopReason: 'end_turn' }, { hook: 'agentStop' });
    await f.send(run.id, undefined, { session: 'fork', prompt: 'Try another parser' });
    await f.send(run.id, { stopReason: 'end_turn' }, { hook: 'agentStop' });
    assert.equal(f.state(run.id), 'done');
    await f.send(run.id, { toolCallId: 'call', toolName: 'bash' }, { session: 'original', hook: 'postToolUse' });
    assert.equal(f.state(run.id), 'done', 'the background session is ignored');
    await f.send(run.id, undefined, { prompt: 'Back to the first parser' });
    assert.equal(f.state(run.id), 'busy', 'a user prompt in the original session is followed');
  } finally {
    await f.close();
  }
});

test('a reporter command without hook arguments runs only the reporter file, as Claude and Codex hooks use it', () => {
  assert.match(
    buildReporterCommand('claude-reporter.cjs'),
    /^ELECTRON_RUN_AS_NODE=1 '[^']+' '[^']+\/claude-reporter\.cjs'$/,
  );
  assert.match(
    buildReporterCommand('copilot-reporter.cjs', 'agentStop'),
    /^ELECTRON_RUN_AS_NODE=1 '[^']+' '[^']+\/copilot-reporter\.cjs' 'agentStop'$/,
  );
});
