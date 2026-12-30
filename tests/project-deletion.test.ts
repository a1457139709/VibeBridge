import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Workbench } from '../app/main/workbench';
import { bindListed, openNoFilter, showList } from './support/bound-workbench';
import { createFakeForges, listedIssue } from './support/fake-forge';
import { openFakeTerminalWorkbench, waitForSnapshot } from './support/fake-terminal';
import { listProjectRuns } from './support/panel-views';
import { panelCounts } from './support/panel-counts';

async function openWithTwoProjects(context: test.TestContext) {
  const { forges } = createFakeForges({ issues: [listedIssue(7)] });
  const opened = await openFakeTerminalWorkbench(context, 'project-deletion', { forges });
  const createProject = async (name: string) => {
    const directory = join(opened.directory, name);
    await mkdir(directory);
    return opened.workbench.createProject({
      name,
      directory,
      panelCount: 1,
      panelCountsByType: panelCounts({ claude: 1 }),
    });
  };
  const neighbour = await createProject('neighbour');
  const target = await createProject('target');
  return { opened, neighbour, target };
}

const summarizeProjects = (workbench: Workbench) =>
  workbench.buildSnapshot().projects.map(project => ({
    id: project.id,
    residentPanelIds: project.residentPanels.map(panel => panel.id),
    ephemeralPanelIds: project.ephemeralPanels.map(panel => panel.id),
    layout: project.layout,
    repositoryPath: project.repository?.path,
    recordedSessions: project.dispatchRecords.map(record => [record.issueNumber, record.sessionId]),
  }));

async function readCachedIssueNumbers(workbench: Workbench, projectId: string) {
  const issueNumbers: (number[] | undefined)[] = [];
  const stop = workbench.subscribe(event => {
    if (event.kind === 'forgeLists' && event.projectId === projectId)
      issueNumbers.push(event.lists.issues.loadedList?.items.map(issue => issue.number));
  });
  await workbench.forgeSidebar.showList(projectId, { tab: 'issues', filter: openNoFilter });
  stop();
  return issueNumbers[0];
}

test('a deletion that cannot be written keeps the whole project, in the app and in the database, and can be retried', async context => {
  const { opened, neighbour, target } = await openWithTwoProjects(context);
  const { workbench } = opened;
  const projectId = target.project.id;
  const [{ run, panelId }] = target.launches;
  await bindListed(workbench, projectId, 'octo/tools');
  await opened.terminal().reportStatus(run.id, {
    hook_event_name: 'SessionStart',
    source: 'startup',
    session_id: 'session',
    cwd: target.project.directory,
  });
  await workbench.dispatchIssue(projectId, {
    issue: { number: 7, title: 'Issue 7' },
    workflowId: 'matt',
    commandId: 'implement',
    dispatchPanel: { kind: 'existing', panelId },
    invertMethod: false,
  });
  await waitForSnapshot(workbench, ({ projects }) => projects[1].dispatchRecords.some(record => record.sessionId));
  await workbench.addPanel(projectId, 'claude');
  await showList(workbench, projectId);
  const projectsBefore = summarizeProjects(workbench);

  const database = new DatabaseSync(join(opened.directory, 'projects.sqlite'));
  context.after(() => database.close());
  database.exec(
    "CREATE TRIGGER refuse_deletion BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT, 'deletion refused'); END",
  );
  await assert.rejects(workbench.deleteProject(projectId), /projectStorageFailed.*deletion refused/);
  assert.deepEqual(summarizeProjects(workbench), projectsBefore);
  assert.equal(workbench.buildSnapshot().activeProjectId, projectId);
  assert.deepEqual(await readCachedIssueNumbers(workbench, projectId), [7]);

  const reopened = await opened.reopen();
  assert.deepEqual(
    summarizeProjects(reopened),
    projectsBefore.map(project => ({ ...project, ephemeralPanelIds: [] })),
  );
  assert.equal(reopened.buildSnapshot().activeProjectId, projectId);

  database.exec('DROP TRIGGER refuse_deletion');
  await reopened.deleteProject(projectId);
  assert.deepEqual(
    summarizeProjects(reopened).map(project => project.id),
    [neighbour.project.id],
  );
  for (const table of ['panels', 'panel_layouts', 'bound_repositories', 'dispatches_with_skill'])
    assert.deepEqual(database.prepare(`SELECT * FROM ${table} WHERE project_id=?`).all(projectId), []);
});

test('deleting the current project activates its neighbour and starts the resident panels the neighbour had not started yet', async context => {
  const { opened, neighbour, target } = await openWithTwoProjects(context);
  const reopened = await opened.reopen();
  await reopened.startActiveProjectPanels();
  const listStartedRunIds = () => opened.terminal().starts.map(start => start.id);
  const [targetRun] = listProjectRuns(reopened.buildSnapshot(), target.project.id);
  assert.deepEqual(listStartedRunIds(), [targetRun.id]);
  await reopened.deleteProject(target.project.id);
  assert.equal(reopened.buildSnapshot().activeProjectId, neighbour.project.id);
  const [neighbourRun] = listProjectRuns(reopened.buildSnapshot(), neighbour.project.id);
  assert.deepEqual(listStartedRunIds(), [targetRun.id, neighbourRun.id]);
});

test('changes queued behind the deletion of their project are refused, and the remaining project stays the active one', async context => {
  const { opened, neighbour, target } = await openWithTwoProjects(context);
  const { workbench } = opened;
  const { id, directory } = target.project;
  const deletion = workbench.deleteProject(id);
  const refusals = [
    workbench.activateProject(id),
    workbench.editProject(id, { edit: { name: 'Too late', directory }, restart: false }),
    workbench.deleteProject(id),
    workbench.addPanel(id, 'claude'),
  ].map(change => assert.rejects(change, /projectMissing/));
  await Promise.all([deletion, ...refusals]);
  for (const { projects, activeProjectId } of [workbench.buildSnapshot(), (await opened.reopen()).buildSnapshot()]) {
    assert.deepEqual(
      projects.map(project => project.id),
      [neighbour.project.id],
    );
    assert.equal(activeProjectId, neighbour.project.id);
  }
});
