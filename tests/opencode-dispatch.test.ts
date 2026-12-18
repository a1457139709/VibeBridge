import test from 'node:test';
import assert from 'node:assert/strict';
import { ghDouble } from './support/gh-double';
import { bindListed, day, forgeAccount } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { firstCapture } from './support/expected';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { panelCounts } from './support/panel-counts';
import { createFakeTerminals } from './support/fake-terminal';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const issueUrl = 'https://github.com/octo/tools/issues/7';

type DispatchPanel = { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'opencode' };

async function dispatchingToTheTerminal(context: test.TestContext, configured: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const directory = await testDirectory(context, 'opencode-dispatch');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, false, terminals);
  context.after(() => workbench.quit());
  const { launchCommands } = workbench.buildSnapshot().settings;
  await workbench.saveSettings({
    launchCommands: { ...launchCommands, opencode: { command: 'opencode', args: configured } },
  });
  const {
    project,
    launches: [{ run }],
  } = await workbench.createProject({
    name: 'OpenCode dispatch',
    directory,
    total: 1,
    counts: panelCounts({ opencode: 1 }),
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
    'submitting to an existing OpenCode panel writes the skill as an @ mention and presses Enter',
    false,
    `${paste(`@implement ${issueUrl}`)}\r`,
  ],
  [
    'filling an existing OpenCode panel pastes the skill as an @ mention without pressing Enter',
    true,
    paste(`@implement ${issueUrl}`),
  ],
] as const)
  test(title, async context => {
    const f = await dispatchingToTheTerminal(context);
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, invert);
    assert.equal(f.terminal.inputsOf(f.run.id).join(''), entered);
  });

for (const [configured, launched] of [
  [[], ['--prompt', `@implement ${issueUrl}`]],
  [
    ['--print-logs', '--', 'after'],
    ['--print-logs', '--prompt', `@implement ${issueUrl}`, '--', 'after'],
  ],
] as const)
  test(`submitting to a new OpenCode panel configured with ${JSON.stringify(configured)} launches it with the skill as its --prompt option, before any --`, async context => {
    const f = await dispatchingToTheTerminal(context, [...configured]);
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'opencode' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    assert.deepEqual(f.terminal.commandOf(run.id).args, launched);
  });

async function dispatchingThroughTheHost(context: test.TestContext) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const f = await fixture('opencode');
  const {
    project,
    launches: [{ run }],
  } = await f.create();
  await bindListed(f.workbench, project.id, 'octo/tools');
  const typed = async (runId: string) => {
    await f.send(runId, undefined, { typed: true });
    const text: string = JSON.parse(firstCapture(f.output(runId), /TYPED:([^\r\n]*)\r\n(?![\s\S]*TYPED:)/));
    return text;
  };
  const records = () => f.workbench.buildSnapshot().projects[0].dispatches;
  const enterSession = async (runId: string, sessionID: string) => {
    await f.send(runId, undefined, { session: { id: sessionID, title: 'Implement issue 7' } });
    await f.send(runId, undefined, { route: { type: 'session', sessionID } });
    await f.send(runId, { type: 'session.execution.started', data: { sessionID } });
  };
  const dispatch = (dispatchPanel: DispatchPanel, invert = false) =>
    f.workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { ...f, run, typed, records, enterSession, dispatch };
}

test('a dispatch to an existing OpenCode panel that reports Ready is recorded on the session it then shows', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    await until(() => f.state(f.run.id) === 'ready');
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId });
    await f.enterSession(f.run.id, 'ses_root');
    await until(() => f.records()[0]?.sessionId === 'ses_root');
    assert.deepEqual(
      f.records().map(record => [record.panelType, record.skill, record.sessionId]),
      [['opencode', 'implement', 'ses_root']],
    );
  } finally {
    await f.close();
  }
});

test('filling a new OpenCode panel pastes the skill once its home route reports Ready, and records the first session', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'opencode' }, true);
    const panel = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId);
    assert.ok(panel?.run, 'the new panel is in the tray with a run');
    const { run } = panel;
    await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
    await until(() => f.state(run.id) === 'ready');
    await f.send(run.id, undefined, { arguments: true });
    assert.deepEqual(JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/)), []);
    assert.equal(await f.typed(run.id), paste(`@implement ${issueUrl}`));
    assert.equal(f.records()[0]?.sessionId, undefined, 'no session until the user submits');
    await f.enterSession(run.id, 'ses_new');
    await until(() => f.records()[0]?.sessionId === 'ses_new');
  } finally {
    await f.close();
  }
});

test('a submitted dispatch to a new OpenCode panel is recorded on the session it starts', async context => {
  const f = await dispatchingThroughTheHost(context);
  try {
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'opencode' });
    const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
    assert.ok(run, 'the new panel is in the tray with a run');
    await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
    await f.enterSession(run.id, 'ses_prompted');
    await until(() => f.records()[0]?.sessionId === 'ses_prompted');
  } finally {
    await f.close();
  }
});
