import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchToSession, listRecordedSessions } from './support/dispatches';

test("deleting a project's dispatches drops its records and pending dispatches, and keeps another project's record saved after the deletion was prepared", async context => {
  const f = await dispatchToSession(context);
  await f.dispatches.dispatchIssue(f.project.id, f.buildNewPanelRequest(8));
  const otherPanel = f.openPanel(f.otherProject);
  f.runs.reportSession(otherPanel.run.id, 'other-session');
  await f.dispatches.dispatchIssue(f.otherProject.id, f.buildRequest(otherPanel.id, 9));
  const deletion = f.dispatches.prepareDeletion(f.project.id);
  await f.dispatches.dispatchIssue(f.otherProject.id, f.buildRequest(otherPanel.id, 10));
  await f.database.write(deletion.statements);
  deletion.applyToMemory();
  const reopened = await f.reopenDispatches();
  for (const dispatches of [f.dispatches, reopened]) {
    assert.deepEqual(listRecordedSessions(dispatches, f.project.id), []);
    assert.deepEqual(listRecordedSessions(dispatches, f.otherProject.id), [
      [9, 'other-session'],
      [10, 'other-session'],
    ]);
  }
});

test("preparing to delete a project's dispatches changes neither the shown records nor the saved ones", async context => {
  const f = await dispatchToSession(context);
  f.dispatches.prepareDeletion(f.project.id);
  assert.deepEqual(listRecordedSessions(f.dispatches, f.project.id), [[7, 'session']]);
  assert.deepEqual(listRecordedSessions(await f.reopenDispatches(), f.project.id), [[7, 'session']]);
});
