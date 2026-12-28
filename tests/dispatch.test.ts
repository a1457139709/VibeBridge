import test from 'node:test';
import assert from 'node:assert/strict';
import { bindListed } from './support/bound-workbench';
import { createFakeForges, listedIssue, boundRepository } from './support/fake-forge';
import { fixture, until } from './support/cli-double';
import { Workbench } from '../app/main/workbench';
import { encodeMessage } from '#shared/messages';
import type { Snapshot } from '#shared/model';
import { firstCapture } from './support/expected';
import { testDirectory } from './support/directory';
import { panelCounts } from './support/panel-counts';
import { createFakeTerminals, waitForSnapshot } from './support/fake-terminal';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const other = { id: 'R_other', path: 'octo/other' };
const recordsIn = (snapshot: Snapshot) => snapshot.projects[0].dispatchRecords;

async function dispatching(context: test.TestContext) {
  const { forge, forges } = createFakeForges({
    repositories: [boundRepository, other],
    issues: [listedIssue(7), listedIssue(8)],
  });
  const directory = await testDirectory(context, 'dispatch');
  const terminals = createFakeTerminals();
  const workbench = await Workbench.open(directory, { createTerminal: terminals.createTerminal, forges });
  const reopen = () => Workbench.open(directory, { createTerminal: createFakeTerminals().createTerminal, forges });
  const terminal = terminals.latest();
  const close = () => workbench.quit();
  try {
    const { launchCommands } = workbench.buildSnapshot().settings;
    await workbench.settings.save({
      launchCommands: { ...launchCommands, claude: { command: 'claude', args: ['--configured'] } },
    });
    const {
      project,
      launches: [{ run }],
    } = await workbench.createProject({
      name: 'Dispatch',
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ claude: 1 }),
    });
    await bindListed(workbench, project.id, 'octo/tools');
    const startSession = (runId: string, session: string, source = 'startup') =>
      terminal.reportStatus(runId, { hook_event_name: 'SessionStart', source, session_id: session, cwd: directory });
    const session = 'session-existing';
    await startSession(run.id, session);
    const records = () => recordsIn(workbench.buildSnapshot());
    const recorded = (count: number) => waitForSnapshot(workbench, snapshot => recordsIn(snapshot).length === count);
    const dispatch = (number: number) =>
      workbench.dispatchIssue(project.id, {
        issue: { number, title: `Issue ${number}` },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'existing', panelId: run.panelId },
        invertMethod: false,
      });
    const dispatchNew = async (number: number) => {
      const { panelId } = await workbench.dispatchIssue(project.id, {
        issue: { number, title: `Issue ${number}` },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'new', panelType: 'claude' },
        invertMethod: false,
      });
      const panel = workbench.buildSnapshot().projects[0].ephemeralPanels.find(panel => panel.id === panelId);
      assert.ok(panel?.run, 'the new panel is in the tray with a run');
      return panel.run;
    };
    return {
      forge,
      reopen,
      directory,
      workbench,
      terminal,
      projectId: project.id,
      run,
      session,
      typed: (runId = run.id) => terminal.inputsOf(runId).join(''),
      startSession,
      records,
      recorded,
      dispatch,
      dispatchNew,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test('submitting to an existing panel pastes the command for its Agent type, then presses Enter, and records the dispatch with its skill on its session', async context => {
  const f = await dispatching(context);
  try {
    await f.dispatch(7);
    assert.equal(f.typed(), `${paste('/implement https://github.com/octo/tools/issues/7')}\r`);
    await f.recorded(1);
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

test('a dispatch made after its repository was renamed still shows under the binding after the app reopens', async context => {
  const f = await dispatching(context);
  let reopened: Workbench | undefined;
  try {
    f.forge.repositories = [{ ...boundRepository, path: 'octo/tools-x' }, other];
    await f.dispatch(7);
    await f.recorded(1);
    await f.workbench.quit();
    reopened = await f.reopen();
    const [project] = reopened.buildSnapshot().projects;
    assert.deepEqual(project.repository, { forgeId: 'github', host: 'github.com', ...boundRepository });
    assert.deepEqual(
      project.dispatchRecords.map(record => record.issueNumber),
      [7],
    );
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a fill-only command is pasted after what the input holds without pressing Enter', async context => {
  const f = await dispatching(context);
  try {
    const { workflows } = f.workbench.buildSnapshot().settings;
    workflows.matt.commands['to-spec'] = { method: 'fill' };
    await f.workbench.settings.save({ workflows });
    await f.workbench.dispatchIssue(f.projectId, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'to-spec',
      dispatchPanel: { kind: 'existing', panelId: f.run.panelId },
      invertMethod: false,
    });
    await f.workbench.dispatchIssue(f.projectId, {
      issue: { number: 8, title: 'Issue 8' },
      workflowId: 'matt',
      commandId: 'triage',
      dispatchPanel: { kind: 'existing', panelId: f.run.panelId },
      invertMethod: false,
    });
    assert.equal(
      f.typed(),
      `${paste('/to-spec https://github.com/octo/tools/issues/7')}${paste('/triage look at https://github.com/octo/tools/issues/8')}\r`,
    );
    await f.recorded(2);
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
    const { workflows } = f.workbench.buildSnapshot().settings;
    workflows.matt.commands['to-spec'] = { method: 'fill' };
    await f.workbench.settings.save({ workflows });
    const toPanel = (commandId: string, number: number, invert: boolean) =>
      f.workbench.dispatchIssue(f.projectId, {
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
      f.typed(),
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
    await f.recorded(1);
    assert.equal(f.records()[0].location?.panelId, f.run.panelId);
    await f.startSession(f.run.id, 'cleared', 'clear');
    assert.equal(f.records()[0].location, null);
    await f.startSession(f.run.id, f.session, 'resume');
    assert.equal(f.records()[0].location?.panelId, f.run.panelId);
  } finally {
    await f.close();
  }
});

const located = (workbench: Workbench) =>
  workbench
    .buildSnapshot()
    .projects[0].dispatchRecords.map(record => [record.issueNumber, record.location?.panelId ?? null]);

test('records stay after their panel closes and after the app reopens, where no panel is on their session', async context => {
  const f = await dispatching(context);
  let reopened: Workbench | undefined;
  try {
    await f.dispatch(7);
    await f.dispatch(8);
    await f.recorded(2);
    assert.deepEqual(located(f.workbench), [
      [7, f.run.panelId],
      [8, f.run.panelId],
    ]);
    await f.workbench.closePanel(f.projectId, f.run.panelId);
    assert.deepEqual(located(f.workbench), [
      [7, null],
      [8, null],
    ]);
    await f.workbench.quit();
    reopened = await f.reopen();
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
    await f.recorded(1);
    await bind('octo/other');
    assert.deepEqual(located(f.workbench), []);
    await bind('octo/tools');
    assert.deepEqual(located(f.workbench), [[7, f.run.panelId]]);
    await f.workbench.deleteProject(f.projectId);
    await f.workbench.quit();
    reopened = await f.reopen();
    assert.deepEqual(reopened.buildSnapshot().projects, []);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('submitting to a new panel launches it in the tray with the command after the configured arguments, unopened', async context => {
  const f = await dispatching(context);
  try {
    const run = await f.dispatchNew(7);
    assert.deepEqual(
      f.workbench.buildSnapshot().projects[0].ephemeralPanels.map(panel => panel.id),
      [run.panelId],
    );
    assert.deepEqual(f.terminal.commandOf(run.id).args.slice(0, 2), [
      '--configured',
      '/implement https://github.com/octo/tools/issues/7',
    ]);
    assert.equal(f.typed(run.id), '');
  } finally {
    await f.close();
  }
});

test("a new panel's dispatch locates its panel at once, and is recorded on the first session it reports", async context => {
  const f = await dispatching(context);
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
    await f.startSession(run.id, 'session-new');
    await waitForSnapshot(f.workbench, snapshot => recordsIn(snapshot)[0]?.sessionId === 'session-new');
    await f.startSession(run.id, 'cleared', 'clear');
    assert.deepEqual(located(f.workbench), [[7, null]]);
    await f.startSession(run.id, 'session-new', 'resume');
    assert.deepEqual(located(f.workbench), [[7, run.panelId]]);
    await f.workbench.quit();
    reopened = await f.reopen();
    assert.deepEqual(located(reopened), [[7, null]]);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a new panel that ends before reporting a session leaves no record', async context => {
  const f = await dispatching(context);
  let reopened: Workbench | undefined;
  try {
    const run = await f.dispatchNew(7);
    await f.workbench.closePanel(f.projectId, run.panelId);
    assert.deepEqual(located(f.workbench), []);
    await f.workbench.quit();
    reopened = await f.reopen();
    assert.deepEqual(located(reopened), []);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('a new panel whose Agent fails to launch is withdrawn, fails the dispatch and leaves no record', async context => {
  const f = await dispatching(context);
  try {
    const { launchCommands } = f.workbench.buildSnapshot().settings;
    await f.workbench.settings.save({
      launchCommands: { ...launchCommands, codex: { command: '/no-such-agent', args: [] } },
    });
    f.terminal.missingCommands.add('/no-such-agent');
    await assert.rejects(
      f.workbench.dispatchIssue(f.projectId, {
        issue: { number: 7, title: 'Issue 7' },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'new', panelType: 'codex' },
        invertMethod: false,
      }),
      { message: encodeMessage('launchFailed') },
    );
    assert.deepEqual(f.workbench.buildSnapshot().projects[0].ephemeralPanels, []);
    assert.deepEqual(located(f.workbench), []);
  } finally {
    await f.close();
  }
});

test('while a filled new panel is not ready yet, other projects, closing the panel, deleting the project and quitting all go on', async context => {
  const f = await dispatching(context);
  try {
    const fillNewPanel = (projectId: string) =>
      f.workbench.dispatchIssue(projectId, {
        issue: { number: 7, title: 'Issue 7' },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'new', panelType: 'claude' },
        invertMethod: true,
      });
    const { panelId } = await fillNewPanel(f.projectId);
    const { project: otherProject } = await f.workbench.createProject({
      name: 'Other',
      directory: await testDirectory(context, 'dispatch-other'),
      panelCount: 1,
      panelCountsByType: panelCounts({ claude: 1 }),
    });
    await f.workbench.closePanel(f.projectId, panelId);
    assert.deepEqual(f.workbench.buildSnapshot().projects[0].ephemeralPanels, []);
    assert.deepEqual(f.records(), []);
    await fillNewPanel(f.projectId);
    await f.workbench.deleteProject(f.projectId);
    assert.deepEqual(
      f.workbench.buildSnapshot().projects.map(({ id }) => id),
      [otherProject.id],
    );
    await bindListed(f.workbench, otherProject.id, 'octo/tools');
    await fillNewPanel(otherProject.id);
    await f.workbench.quit();
    assert.deepEqual(f.workbench.buildSnapshot().errors, []);
  } finally {
    await f.close();
  }
});

async function dispatchingThroughTheHost(context: test.TestContext) {
  const { forges } = createFakeForges({ issues: [listedIssue(7)] });
  const f = await fixture('claude', ['--raw-input', '--late-session'], { forges });
  const { project } = await f.create();
  await bindListed(f.workbench, project.id, 'octo/tools');
  const typed = async (runId: string) => {
    await f.send(runId, undefined, { typed: true });
    const text: string = JSON.parse(firstCapture(f.output(runId), /TYPED:([^\r\n]*)\r\n(?![\s\S]*TYPED:)/));
    return text;
  };
  const dispatchNew = async (number: number, invert = false) => {
    const { panelId } = await f.workbench.dispatchIssue(project.id, {
      issue: { number, title: `Issue ${number}` },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel: { kind: 'new', panelType: 'claude' },
      invertMethod: invert,
    });
    const panel = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(panel => panel.id === panelId);
    assert.ok(panel?.run, 'the new panel is in the tray with a run');
    const { run } = panel;
    await until(
      () => f.output(run.id).includes('CLI-DOUBLE-READY'),
      () => f.output(run.id),
    );
    return run;
  };
  const start = (runId: string) => f.send(runId, { hook_event_name: 'SessionStart', source: 'startup' });
  return { ...f, typed, dispatchNew, start };
}

test('filling a new panel pastes the command once it reports ready, without pressing Enter', async context => {
  const f = await dispatchingThroughTheHost(context);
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
