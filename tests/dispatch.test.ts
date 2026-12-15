import test from 'node:test';
import assert from 'node:assert/strict';
import { ghDouble } from './support/gh-double';
import { bindListed, day, showList } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { Workbench } from '../app/main/workbench';
import { ProjectStore } from '../app/main/persistence/storage';
import { message } from '../app/shared/messages';
import { firstCapture } from './support/expected';

const issue = (number: number) => ({
  number,
  title: `Issue ${number}`,
  state: 'OPEN' as const,
  createdAt: day(number),
  labels: [],
});
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
let lastRepositoryId = 9000;

async function dispatching(context: test.TestContext, { lateSession = false } = {}) {
  const toolsId = ++lastRepositoryId;
  const gh = await ghDouble(context, {
    account: 'octo',
    repositories: [{ id: toolsId, path: 'octo/tools' }, 'octo/other'],
    issues: [issue(7), issue(8)],
  });
  const f = await fixture('claude', ['--raw-input', ...(lateSession ? ['--late-session'] : [])]);
  const {
    project,
    launches: [{ run }],
  } = await f.create();
  await bindListed(f.workbench, project.id, 'octo/tools');
  const session = `session-${run.pid}`;
  if (!lateSession) await until(() => f.workbench.snapshot().projects[0].residentPanels[0].status === 'ready');
  const typed = async (runId = run.id) => {
    await f.send(runId, undefined, { typed: true });
    const text: string = JSON.parse(firstCapture(f.output(runId), /TYPED:([^\r\n]*)\r\n(?![\s\S]*TYPED:)/));
    return text;
  };
  const records = () => f.workbench.snapshot().projects[0].dispatches;
  const dispatch = (number: number) =>
    f.workbench.dispatch(project.id, {
      issue: { number, title: `Issue ${number}` },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel: { kind: 'existing', panelId: run.panelId },
      invertMethod: false,
    });
  const dispatchNew = async (number: number, invert = false) => {
    const { panelId } = await f.workbench.dispatch(project.id, {
      issue: { number, title: `Issue ${number}` },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel: { kind: 'new', panelType: 'claude' },
      invertMethod: invert,
    });
    const panel = f.workbench.snapshot().projects[0].ephemeralPanels.find(panel => panel.id === panelId);
    assert.ok(panel?.run, 'the new panel is in the tray with a run');
    const { run } = panel;
    await until(
      () => f.output(run.id).includes('CLI-DOUBLE-READY'),
      () => f.output(run.id),
    );
    return run;
  };
  const start = (runId: string) => f.send(runId, { hook_event_name: 'SessionStart', source: 'startup' });
  return { ...f, gh, toolsId, projectId: project.id, run, session, typed, records, dispatch, dispatchNew, start };
}

test('submitting to an existing panel pastes the command for its Agent type, then presses Enter, and records the dispatch with its skill on its session', async context => {
  const f = await dispatching(context);
  try {
    await f.dispatch(7);
    assert.equal(await f.typed(), `${paste('/implement https://github.com/octo/tools/issues/7')}\r`);
    await until(() => f.records().length === 1);
    const [record] = f.records();
    assert.deepEqual(
      { ...record, dispatchedAt: undefined },
      {
        issueNumber: 7,
        panelType: 'claude',
        skill: 'implement',
        sessionId: f.session,
        dispatchedAt: undefined,
        location: { projectId: f.projectId, panelId: f.run.panelId },
      },
    );
    assert.ok(!Number.isNaN(Date.parse(record.dispatchedAt)));
  } finally {
    await f.close();
  }
});

test("a dispatch links the issue at its repository's current path once a read located the renamed repository", async context => {
  const f = await dispatching(context);
  try {
    await f.gh.set({
      account: 'octo',
      repositories: [{ id: f.toolsId, path: 'octo/tools-x' }, 'octo/other'],
      issues: [issue(7)],
    });
    await showList(f.workbench, f.projectId);
    await f.dispatch(7);
    assert.equal(await f.typed(), `${paste('/implement https://github.com/octo/tools-x/issues/7')}\r`);
  } finally {
    await f.close();
  }
});

test('a dispatch is recorded with the path its repository was at when dispatched, and still shows under the binding', async context => {
  const f = await dispatching(context);
  let store: ProjectStore | undefined;
  try {
    await f.gh.set({
      account: 'octo',
      repositories: [{ id: f.toolsId, path: 'octo/tools-x' }, 'octo/other'],
      issues: [issue(7)],
    });
    await showList(f.workbench, f.projectId);
    await f.dispatch(7);
    await until(() => f.records().length === 1);
    await f.workbench.quit();
    store = await ProjectStore.open(f.directory);
    const { dispatches } = await store.load();
    assert.deepEqual(
      dispatches.map(record => record.repository),
      [{ forge: 'github', host: 'github.com', id: String(f.toolsId), path: 'octo/tools-x' }],
    );
  } finally {
    await store?.close();
    await f.close();
  }
});

test('a fill-only command is pasted after what the input holds without pressing Enter', async context => {
  const f = await dispatching(context);
  try {
    const { workflows } = f.workbench.snapshot().settings;
    workflows.matt.commands['to-spec'] = { method: 'fill' };
    await f.workbench.saveSettings({ workflows });
    await f.workbench.dispatch(f.projectId, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'to-spec',
      dispatchPanel: { kind: 'existing', panelId: f.run.panelId },
      invertMethod: false,
    });
    await f.workbench.dispatch(f.projectId, {
      issue: { number: 8, title: 'Issue 8' },
      workflowId: 'matt',
      commandId: 'triage',
      dispatchPanel: { kind: 'existing', panelId: f.run.panelId },
      invertMethod: false,
    });
    assert.equal(
      await f.typed(),
      `${paste('/to-spec https://github.com/octo/tools/issues/7')}${paste('/triage look at https://github.com/octo/tools/issues/8')}\r`,
    );
    await until(() => f.records().length === 2);
    assert.deepEqual(
      f.records().map(record => [record.issueNumber, record.skill]),
      [
        [7, 'to-spec'],
        [8, 'triage'],
      ],
    );
  } finally {
    await f.close();
  }
});

test("inverting a dispatch inverts the command's dispatch method for that dispatch only", async context => {
  const f = await dispatching(context);
  try {
    const { workflows } = f.workbench.snapshot().settings;
    workflows.matt.commands['to-spec'] = { method: 'fill' };
    await f.workbench.saveSettings({ workflows });
    const toPanel = (commandId: string, number: number, invert: boolean) =>
      f.workbench.dispatch(f.projectId, {
        issue: { number, title: `Issue ${number}` },
        workflowId: 'matt',
        commandId,
        dispatchPanel: { kind: 'existing', panelId: f.run.panelId },
        invertMethod: invert,
      });
    assert.equal((await toPanel('implement', 7, true)).method, 'fill');
    assert.equal((await toPanel('to-spec', 8, true)).method, 'submit');
    assert.equal((await toPanel('to-spec', 7, false)).method, 'fill');
    assert.equal(
      await f.typed(),
      `${paste('/implement https://github.com/octo/tools/issues/7')}${paste('/to-spec https://github.com/octo/tools/issues/8')}\r` +
        paste('/to-spec https://github.com/octo/tools/issues/7'),
    );
  } finally {
    await f.close();
  }
});

test('a record locates no panel once the panel switches session, and the panel again when it resumes that session', async context => {
  const f = await dispatching(context);
  try {
    await f.dispatch(7);
    await until(() => f.records()[0]?.location?.panelId === f.run.panelId);
    await f.send(f.run.id, { hook_event_name: 'SessionStart', source: 'clear', session_id: 'cleared' });
    await until(() => f.records()[0].location === null);
    await f.send(f.run.id, { hook_event_name: 'SessionStart', source: 'resume', session_id: f.session });
    await until(() => f.records()[0].location?.panelId === f.run.panelId);
  } finally {
    await f.close();
  }
});

const located = (workbench: Workbench) =>
  workbench.snapshot().projects[0].dispatches.map(record => [record.issueNumber, record.location?.panelId ?? null]);

test('records stay after their panel closes and after the app reopens, where no panel is on their session', async context => {
  const f = await dispatching(context);
  let reopened: Workbench | undefined;
  try {
    await f.dispatch(7);
    await f.dispatch(8);
    await until(() => located(f.workbench).length === 2);
    assert.deepEqual(located(f.workbench), [
      [7, f.run.panelId],
      [8, f.run.panelId],
    ]);
    await f.workbench.closePanel(f.projectId, f.run.panelId);
    await until(() => located(f.workbench).every(([, panel]) => panel === null));
    assert.deepEqual(located(f.workbench), [
      [7, null],
      [8, null],
    ]);
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(located(reopened), [
      [7, null],
      [8, null],
    ]);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('rebinding shows only the records of the bound repository and keeps the others; deleting the project deletes its records', async context => {
  const f = await dispatching(context);
  const bind = (path: string) => bindListed(f.workbench, f.projectId, path);
  let reopened: Workbench | undefined;
  try {
    await f.dispatch(7);
    await until(() => located(f.workbench).length === 1);
    await bind('octo/other');
    assert.deepEqual(located(f.workbench), []);
    await bind('octo/tools');
    assert.deepEqual(located(f.workbench), [[7, f.run.panelId]]);
    await f.workbench.deleteProject(f.projectId);
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(reopened.snapshot().projects, []);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('submitting to a new panel launches it in the tray with the command after the configured arguments, unopened', async context => {
  const f = await dispatching(context, { lateSession: true });
  try {
    const run = await f.dispatchNew(7);
    assert.deepEqual(
      f.workbench.snapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [run.panelId],
    );
    await f.send(run.id, undefined, { arguments: true });
    const args: string[] = JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/));
    assert.deepEqual(args.slice(0, 3), [
      '--raw-input',
      '--late-session',
      '/implement https://github.com/octo/tools/issues/7',
    ]);
  } finally {
    await f.close();
  }
});

test('filling a new panel pastes the command once it reports ready, without pressing Enter', async context => {
  const f = await dispatching(context, { lateSession: true });
  try {
    const run = await f.dispatchNew(7, true);
    await f.send(run.id, undefined, { arguments: true });
    const args: string[] = JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/));
    assert.deepEqual(args.slice(0, 2), ['--raw-input', '--late-session'], 'the configured arguments only');
    assert.ok(!args.some(arg => arg.includes('/implement')));
    await f.start(run.id);
    assert.equal(await f.typed(run.id), `[SessionStart]${paste('/implement https://github.com/octo/tools/issues/7')}`);
  } finally {
    await f.close();
  }
});

test("a new panel's dispatch locates its panel at once, and is recorded on the first session it reports", async context => {
  const f = await dispatching(context, { lateSession: true });
  let reopened: Workbench | undefined;
  try {
    const run = await f.dispatchNew(7);
    assert.deepEqual(located(f.workbench), [[7, run.panelId]], 'shown before the panel reports a session');
    const [waiting] = f.records();
    assert.deepEqual(
      { ...waiting, dispatchedAt: undefined },
      {
        issueNumber: 7,
        panelType: 'claude',
        skill: 'implement',
        dispatchedAt: undefined,
        sessionId: undefined,
        location: { projectId: f.projectId, panelId: run.panelId },
      },
      'no session ID until the panel reports one',
    );
    await f.start(run.id);
    await until(() => f.records()[0]?.sessionId === `session-${run.pid}`);
    await f.send(run.id, { hook_event_name: 'SessionStart', source: 'clear', session_id: 'cleared' });
    await until(() => located(f.workbench)[0]?.[1] === null);
    await f.send(run.id, { hook_event_name: 'SessionStart', source: 'resume', session_id: `session-${run.pid}` });
    await until(() => located(f.workbench)[0]?.[1] === run.panelId);
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(located(reopened), [[7, null]]);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a new panel that ends before reporting a session leaves no record', async context => {
  const f = await dispatching(context, { lateSession: true });
  let reopened: Workbench | undefined;
  try {
    const run = await f.dispatchNew(7);
    await f.workbench.closePanel(f.projectId, run.panelId);
    assert.deepEqual(located(f.workbench), []);
    await f.workbench.quit();
    reopened = await Workbench.open(f.directory);
    assert.deepEqual(located(reopened), []);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a new panel whose Agent fails to launch is withdrawn, fails the dispatch and leaves no record', async context => {
  const f = await dispatching(context);
  try {
    const { launchCommands } = f.workbench.snapshot().settings;
    await f.workbench.saveSettings({
      launchCommands: { ...launchCommands, codex: { command: '/no-such-agent', args: [] } },
    });
    await assert.rejects(
      f.workbench.dispatch(f.projectId, {
        issue: { number: 7, title: 'Issue 7' },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'new', panelType: 'codex' },
        invertMethod: false,
      }),
      { message: message('launchFailed') },
    );
    assert.deepEqual(f.workbench.snapshot().projects[0].ephemeralPanels, []);
    assert.deepEqual(located(f.workbench), []);
  } finally {
    await f.close();
  }
});
