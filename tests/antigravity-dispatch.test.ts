import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { installAntigravityPlugin } from '../scripts/antigravity-plugin.mjs';
import { ghDouble } from './support/gh-double';
import { bindListed, day, forgeAccount } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { firstCapture } from './support/expected';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { panelCounts } from './support/panel-counts';
import { createFakeTerminals } from './support/fake-terminal';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const invocation = '/implement https://github.com/octo/tools/issues/7';

type DispatchPanel = { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'antigravity' };

async function dispatchingToTheTerminal(context: test.TestContext, configured: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const directory = await testDirectory(context, 'antigravity-dispatch');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, false, terminals);
  context.after(() => workbench.quit());
  const { launchCommands } = workbench.buildSnapshot().settings;
  await workbench.saveSettings({
    launchCommands: { ...launchCommands, antigravity: { command: 'antigravity', args: configured } },
  });
  const {
    project,
    launches: [{ run }],
  } = await workbench.createProject({
    name: 'Antigravity dispatch',
    directory,
    total: 1,
    counts: panelCounts({ antigravity: 1 }),
  });
  await bindListed(workbench, project.id, 'octo/tools');
  const terminal = terminals.latest();
  const dispatch = (dispatchPanel: DispatchPanel, invert = false) =>
    workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { workbench, terminal, run, dispatch };
}

for (const [title, invert, entered] of [
  [
    'submitting to an existing Antigravity panel writes the skill as a slash command and presses Enter',
    false,
    `${paste(invocation)}\r`,
  ],
  [
    'filling an existing Antigravity panel pastes the skill as a slash command without pressing Enter',
    true,
    paste(invocation),
  ],
] as const)
  test(title, async context => {
    const f = await dispatchingToTheTerminal(context);
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, invert);
    assert.equal(f.terminal.inputsOf(f.run.id).join(''), entered);
  });

test('filling a new Antigravity panel, a dispatch method Antigravity does not declare for a new panel, is refused with the reason and adds no panel and no record', async context => {
  const f = await dispatchingToTheTerminal(context);
  await assert.rejects(f.dispatch({ kind: 'new', panelType: 'antigravity' }, true), {
    message: encodeMessage('dispatchMethodUnsupported', {
      panelType: 'Antigravity',
      method: toNestedMessage(encodeMessage('methodFill')),
      target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
    }),
  });
  const [project] = f.workbench.buildSnapshot().projects;
  assert.deepEqual(project.ephemeralPanels, []);
  assert.deepEqual(project.dispatches, []);
  assert.equal(f.terminal.starts.length, 1);
});

for (const [configured, before, after] of [
  [[], [], []],
  [
    ['--model', 'gemini-3', '--', 'after'],
    ['--model', 'gemini-3'],
    ['--', 'after'],
  ],
] as const)
  test(`submitting to a new Antigravity panel configured with ${JSON.stringify(configured)} launches it with the skill as its -i option, before any --`, async context => {
    const f = await dispatchingToTheTerminal(context, [...configured]);
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'antigravity' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    assert.deepEqual(f.terminal.commandOf(run.id).args, [...before, '-i', invocation, ...after]);
  });

async function dispatchingThroughTheHost(context: test.TestContext) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const plugins = await mkdtemp(resolve("work/antigravity-plugin-'$-"));
  context.after(() => rm(plugins, { recursive: true, force: true }));
  await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: __dirname });
  const f = await fixture('antigravity', ['--plugins', plugins]);
  const {
    project,
    launches: [{ run }],
  } = await f.create();
  await bindListed(f.workbench, project.id, 'octo/tools');
  const records = () => f.workbench.buildSnapshot().projects[0].dispatches;
  const dispatch = (dispatchPanel: DispatchPanel, invert = false) =>
    f.workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { ...f, run, records, dispatch };
}

test('an existing Antigravity panel shows Error before its first prompt, and a submitted dispatch is recorded on the conversation the submission starts', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    assert.equal(f.state(f.run.id), 'error');
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId });
    await until(() => f.records()[0]?.sessionId === `conversation-${f.run.pid}`);
    assert.deepEqual(
      f.records().map(record => [record.panelType, record.skill]),
      [['antigravity', 'implement']],
    );
  } finally {
    await f.close();
  }
});

test('a dispatch filled into an existing Antigravity panel is recorded on the conversation it shows', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    await f.send(f.run.id, undefined, { prompt: 'Fix the parser' });
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, true);
    await until(() => f.records()[0]?.sessionId === `conversation-${f.run.pid}`);
  } finally {
    await f.close();
  }
});

test('a new Antigravity panel receives the skill as its -i option and its dispatch is recorded on the conversation it starts', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'antigravity' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
    assert.equal(JSON.parse(firstCapture(f.output(run.id), /INSTRUCTION:([^\r\n]+)/)), invocation);
    await until(() => f.records()[0]?.sessionId === `conversation-${run.pid}`);
  } finally {
    await f.close();
  }
});

test('the Antigravity double accepts an instruction given as its -i option and, like Antigravity, refuses one given as a positional argument', () => {
  const double = resolve('tests/fixtures/antigravity-cli.cjs');
  const plugins = join(resolve('work'), 'no-antigravity-plugins');
  const optioned = spawnSync(process.execPath, [double, '--plugins', plugins, '-i', invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(optioned.status, 0);
  assert.equal(JSON.parse(firstCapture(optioned.stdout, /INSTRUCTION:([^\r\n]+)/)), invocation);
  const positional = spawnSync(process.execPath, [double, '--plugins', plugins, invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(positional.status, 1);
  assert.ok(!positional.stdout.includes('CLI-DOUBLE-READY'));
});
