import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bindListed, showList } from './support/bound-workbench';
import { createFakeForges, listedIssue, boundRepository } from './support/fake-forge';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { panelCounts } from './support/panel-counts';
import { toPastedInput } from './support/pasted-input';
import { createFakeTerminals, waitForSnapshot } from './support/fake-terminal';

const other = { id: 'R_other', path: 'octo/other' };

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
    await terminal.reportStatus(run.id, {
      hook_event_name: 'SessionStart',
      source: 'startup',
      session_id: 'session-existing',
      cwd: directory,
    });
    const recorded = (count: number) =>
      waitForSnapshot(workbench, ({ projects }) => projects[0].dispatchRecords.length === count);
    const dispatch = (number: number) =>
      workbench.dispatchIssue(project.id, {
        issue: { number, title: `Issue ${number}` },
        workflowId: 'matt',
        commandId: 'implement',
        dispatchPanel: { kind: 'existing', panelId: run.panelId },
        invertMethod: false,
      });
    return {
      forge,
      reopen,
      databaseFile: join(directory, 'projects.sqlite'),
      workbench,
      projectId: project.id,
      run,
      typed: () => terminal.inputsOf(run.id).join(''),
      recorded,
      dispatch,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

test('dispatches made at once to one panel are typed one after the other', async context => {
  const f = await dispatching(context);
  try {
    await Promise.all([f.dispatch(7), f.dispatch(8)]);
    assert.equal(
      f.typed(),
      `${toPastedInput('/implement https://github.com/octo/tools/issues/7')}\r${toPastedInput('/implement https://github.com/octo/tools/issues/8')}\r`,
    );
  } finally {
    await f.close();
  }
});

test("dispatching links the issue at the repository's current path", async context => {
  const f = await dispatching(context);
  try {
    f.forge.repositories = [{ ...boundRepository, path: 'octo/tools-x' }, other];
    await showList(f.workbench, f.projectId);
    await f.dispatch(3);
    assert.equal(f.typed(), `${toPastedInput('/implement https://github.com/octo/tools-x/issues/3')}\r`);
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

const located = (workbench: Workbench) =>
  workbench
    .buildSnapshot()
    .projects[0].dispatchRecords.map(record => [record.issueNumber, record.location?.panelId ?? null]);

test('records show after the app reopens, where no panel is on their session', async context => {
  const f = await dispatching(context);
  let reopened: Workbench | undefined;
  try {
    await f.dispatch(7);
    await f.recorded(1);
    await f.workbench.quit();
    reopened = await f.reopen();
    assert.deepEqual(located(reopened), [[7, null]]);
  } finally {
    await reopened?.quit();
    await f.close();
  }
});

test('rebinding shows only the records of the bound repository and keeps the others; deleting the project deletes its records', async context => {
  const f = await dispatching(context);
  const bind = (path: string) => bindListed(f.workbench, f.projectId, path);
  try {
    await f.dispatch(7);
    await f.recorded(1);
    await bind('octo/other');
    assert.deepEqual(located(f.workbench), []);
    await bind('octo/tools');
    assert.deepEqual(located(f.workbench), [[7, f.run.panelId]]);
    await f.workbench.deleteProject(f.projectId);
    await f.workbench.quit();
    const database = new DatabaseSync(f.databaseFile, { readOnly: true });
    context.after(() => database.close());
    assert.deepEqual(database.prepare('SELECT * FROM dispatches_with_skill').all(), []);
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
