import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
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

type DispatchPanel = { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'copilot' };

async function dispatchingToTheTerminal(context: test.TestContext, configured: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const directory = await testDirectory(context, 'copilot-dispatch');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, false, terminals);
  context.after(() => workbench.quit());
  const { launchCommands } = workbench.buildSnapshot().settings;
  await workbench.saveSettings({
    launchCommands: { ...launchCommands, copilot: { command: 'copilot', args: configured } },
  });
  const {
    project,
    launches: [{ run }],
  } = await workbench.createProject({
    name: 'Copilot dispatch',
    directory,
    total: 1,
    counts: panelCounts({ copilot: 1 }),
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
    'submitting to an existing Copilot panel writes the skill as a slash command and presses Enter',
    false,
    `${paste(invocation)}\r`,
  ],
  [
    'filling an existing Copilot panel pastes the skill as a slash command without pressing Enter',
    true,
    paste(invocation),
  ],
] as const)
  test(title, async context => {
    const f = await dispatchingToTheTerminal(context);
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, invert);
    assert.equal(f.terminal.inputsOf(f.run.id).join(''), entered);
  });

test('filling a new Copilot panel, a dispatch method Copilot does not declare for a new panel, is refused with the reason and adds no panel and no record', async context => {
  const f = await dispatchingToTheTerminal(context);
  await assert.rejects(f.dispatch({ kind: 'new', panelType: 'copilot' }, true), {
    message: encodeMessage('dispatchMethodUnsupported', {
      panelType: 'GitHub Copilot',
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
    ['--model', 'gpt-5', '--', 'after'],
    ['--model', 'gpt-5'],
    ['--', 'after'],
  ],
] as const)
  test(`submitting to a new Copilot panel configured with ${JSON.stringify(configured)} launches it with the skill as its -i option, before any --`, async context => {
    const f = await dispatchingToTheTerminal(context, [...configured]);
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'copilot' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    const launched = f.terminal.commandOf(run.id).args;
    const plugin = launched[launched.indexOf('--plugin-dir') + 1];
    assert.deepEqual(launched, [...before, '-i', invocation, '--plugin-dir', plugin, ...after]);
  });

async function dispatchingThroughTheHost(context: test.TestContext) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const f = await fixture('copilot');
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

test('an existing Copilot panel shows Error before its first prompt, and a submitted dispatch is recorded on the session the submission starts', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    assert.equal(f.state(f.run.id), 'error');
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId });
    await until(() => f.records()[0]?.sessionId === `session-${f.run.pid}`);
    assert.deepEqual(
      f.records().map(record => [record.panelType, record.skill]),
      [['copilot', 'implement']],
    );
  } finally {
    await f.close();
  }
});

test('a dispatch filled into an existing Copilot panel is recorded on the session it shows', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    await f.send(f.run.id, undefined, { prompt: 'Fix the parser' });
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, true);
    await until(() => f.records()[0]?.sessionId === `session-${f.run.pid}`);
  } finally {
    await f.close();
  }
});

test('a new Copilot panel receives the skill as its -i option and its dispatch is recorded on the session it starts', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'copilot' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
    assert.equal(JSON.parse(firstCapture(f.output(run.id), /INSTRUCTION:([^\r\n]+)/)), invocation);
    await until(() => f.records()[0]?.sessionId === `session-${run.pid}`);
  } finally {
    await f.close();
  }
});

test('the Copilot double, like Copilot, refuses an instruction given as a positional argument', () => {
  const launched = spawnSync(process.execPath, [resolve('tests/fixtures/copilot-cli.cjs'), invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(launched.status, 1);
  assert.ok(!launched.stdout.includes('CLI-DOUBLE-READY'));
});
