import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodeMessage } from '../../localization/messages';
import { TerminalClient, type RunStart, type TerminalEvent } from '../main';

const testNode = process.env.VIBEBRIDGE_TEST_NODE;
if (!testNode) throw new Error('VIBEBRIDGE_TEST_NODE is not set. Run the tests through `npm test`, which sets it.');

const echoProgram = `
process.stdout.write('READY\\r\\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', data => {
  if (data.startsWith('title:')) process.stdout.write('\\x1b]2;' + data.slice(6).trim() + '\\x07');
  else process.stdout.write('ECHO:' + data.trim() + '\\r\\n');
});
`;

async function openTerminal(context: TestContext) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', 'terminal-'));
  const events: TerminalEvent[] = [];
  const failures: string[] = [];
  const terminal = new TerminalClient(
    directory,
    event => events.push(event),
    message => failures.push(message),
  );
  let quitting: Promise<void> | undefined;
  const quit = () => (quitting ??= terminal.shutdown());
  context.after(async () => {
    await quit();
    await rm(directory, { recursive: true, force: true });
  });
  const start = (id: string, command: RunStart['command']) =>
    terminal.start({ id, panelId: `panel-${id}`, projectId: 'project', directory, command, extraEnvironment: {} });
  const output = (runId: string) =>
    events.flatMap(event => (event.kind === 'output' && event.runId === runId ? [event.data] : [])).join('');
  const until = async (check: () => boolean) => {
    const deadline = Date.now() + 7000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for the terminal host');
      await new Promise(done => setTimeout(done, 20));
    }
  };
  return { terminal, events, failures, start, output, until, quit };
}

test('a started run reports its output and session title, and reports stopping then exit when stopped', async context => {
  const { terminal, events, failures, start, output, until } = await openTerminal(context);
  const run = await start('run-1', { command: testNode, args: ['-e', echoProgram] });
  assert.equal(run.state, 'running');
  assert.equal(typeof run.pid, 'number');
  assert.deepEqual(events[0], { kind: 'started', run });
  await until(() => output('run-1').includes('READY'));
  await terminal.sendInput('run-1', 'hello\r');
  await until(() => output('run-1').includes('ECHO:hello'));
  await terminal.sendInput('run-1', 'title:Working\r');
  await until(() => events.some(event => event.kind === 'title'));
  assert.deepEqual(
    events.find(event => event.kind === 'title'),
    { kind: 'title', runId: 'run-1', title: 'Working' },
  );
  await terminal.stop('run-1');
  assert.deepEqual(
    events.filter(event => event.kind === 'stopping' || event.kind === 'exit'),
    [
      { kind: 'stopping', runId: 'run-1' },
      { kind: 'exit', runId: 'run-1' },
    ],
  );
  assert.deepEqual(failures, []);
});

test('a run whose command cannot be found starts as failed', async context => {
  const { events, start } = await openTerminal(context);
  const run = await start('run-2', { command: 'vibebridge-missing-command', args: [] });
  assert.deepEqual(run, { id: 'run-2', panelId: 'panel-run-2', projectId: 'project', state: 'failed' });
  assert.deepEqual(events, [{ kind: 'started', run }]);
});

test('checking a command reports its path when it exists and a reason when it does not', async context => {
  const { terminal } = await openTerminal(context);
  assert.deepEqual(await terminal.checkCommand(testNode), { available: true, path: testNode });
  const missing = await terminal.checkCommand('vibebridge-missing-command');
  assert.equal(missing.available, false);
});

test('input, resizing and stopping for a run the host does not know are answered as the host decides', async context => {
  const { terminal } = await openTerminal(context);
  await assert.rejects(terminal.sendInput('unknown', 'x'), { message: encodeMessage('runInvalid') });
  await assert.rejects(terminal.stop('unknown'), { message: encodeMessage('runInvalid') });
  await terminal.resize('unknown', { cols: 80, rows: 24 });
});

test('the host rejects a terminal size outside 1 to 1000', async context => {
  const { terminal, start, output, until } = await openTerminal(context);
  await start('run-3', { command: testNode, args: ['-e', echoProgram] });
  await until(() => output('run-3').includes('READY'));
  await assert.rejects(terminal.resize('run-3', { cols: 0, rows: 24 }), {
    message: encodeMessage('terminalSizeInvalid'),
  });
  await terminal.resize('run-3', { cols: 120, rows: 40 });
});

test('after shutdown the client refuses new requests as quitting', async context => {
  const { terminal, quit } = await openTerminal(context);
  await quit();
  await assert.rejects(terminal.checkCommand(testNode), { message: encodeMessage('quitting') });
});
