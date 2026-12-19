import test from 'node:test';
import assert from 'node:assert/strict';
import { boundToFakeForge, issueDetail } from './support/bound-workbench';
import { listedIssue } from './support/fake-forge';

const three = { kind: 'issue', number: 3 } as const;

test('an issue read ahead opens without asking the forge again', async context => {
  const f = await boundToFakeForge('detail-read-ahead', { issues: [listedIssue(3, { title: 'Read ahead' })] });
  try {
    const sidebar = f.workbench.repositories.sidebar;
    await sidebar.reportPresence({ visible: true, foreground: true, projectId: f.projectId });
    const from = f.forge.requests.length;
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const rested = sidebar.scheduleDetailPrefetch(f.projectId, three);
    context.mock.timers.tick(150);
    context.mock.timers.reset();
    await rested;
    assert.deepEqual(
      f.forge.requests.slice(from).map(({ request, asked }) => [request, asked]),
      [['fetchIssueDetail', 3]],
      'the rest reads the issue',
    );
    const shown = await issueDetail(f.workbench, f.projectId, 3);
    assert.deepEqual([shown.ok && shown.value.title, f.forge.requests.length], ['Read ahead', from + 1]);
  } finally {
    await f.close();
  }
});
