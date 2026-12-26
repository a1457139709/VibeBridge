import test from 'node:test';
import assert from 'node:assert/strict';
import { boundToFakeForge, showList, shownDetail, shownLists } from './support/bound-workbench';
import type { ForgeLists } from '../app/shared/forge-sidebar/sidebar-data';
import { listedIssue, pullRequestSummary, type FakeForge } from './support/fake-forge';

const thirtyIssues = () => Array.from({ length: 30 }, (_, index) => listedIssue(index + 1));

const asked = (forge: FakeForge, from: number) =>
  forge.requests
    .slice(from)
    .map(({ request, asked }) => (Array.isArray(asked) ? `${request} ${asked.join(',')}` : request))
    .sort();

const behind = (projectId: string) => ({ visible: true, foreground: false, projectId });
const inFront = (projectId: string) => ({ visible: true, foreground: true, projectId });

test('a background update reads the first page again and rereads the listed items in view past it by number', async () => {
  const f = await boundToFakeForge('visible-rows', { issues: thirtyIssues() });
  try {
    await f.workbench.repositories.sidebar.reportPresence(behind(f.projectId));
    await showList(f.workbench, f.projectId);
    await shownLists(f.workbench, f.projectId, () => f.workbench.repositories.sidebar.fetchNextPage(f.projectId));
    await f.workbench.repositories.sidebar.recordItemsInView(f.projectId, [3, 2, 1]);
    const closed = listedIssue(3, { title: 'Closed while scrolled past', state: 'closed', closedAs: 'completed' });
    f.forge.issues = thirtyIssues()
      .filter(issue => issue.number !== 1)
      .map(issue => (issue.number === 3 ? closed : issue));
    const from = f.forge.requests.length;
    const lists = await shownLists(f.workbench, f.projectId, () =>
      f.workbench.repositories.sidebar.reportPresence(inFront(f.projectId)),
    );
    assert.deepEqual(asked(f.forge, from), ['fetchIssuePage', 'fetchIssuesByNumber 3,2,1']);
    assert.ok(lists.issues.loadedList);
    const rows = lists.issues.loadedList.items;
    assert.equal(rows.length, 30, 'no row is dropped');
    assert.deepEqual(
      rows.slice(-3),
      [closed, listedIssue(2), listedIssue(1)],
      'a visible row shows its new state where it was; one the forge no longer has stays as it was',
    );
    assert.equal(lists.issues.failedPage, null, 'a visible row the forge no longer has is no failure');
  } finally {
    await f.close();
  }
});

test('the visible pull request rows are reread by number', async () => {
  const f = await boundToFakeForge('visible-pull-requests', {
    pullRequests: [pullRequestSummary(12), pullRequestSummary(13)],
  });
  try {
    await f.workbench.repositories.sidebar.reportPresence(behind(f.projectId));
    await showList(f.workbench, f.projectId, { tab: 'pullRequests' });
    await f.workbench.repositories.sidebar.recordItemsInView(f.projectId, [12]);
    const merged = pullRequestSummary(12, {
      state: 'merged',
      checks: 'passed',
      labels: [{ name: 'ui', color: '7057ff' }],
    });
    f.forge.pullRequests = [merged, pullRequestSummary(13)];
    const from = f.forge.requests.length;
    const lists = await shownLists(f.workbench, f.projectId, () =>
      f.workbench.repositories.sidebar.reportPresence(inFront(f.projectId)),
    );
    assert.deepEqual(asked(f.forge, from), ['fetchPullRequestPage', 'fetchPullRequestsByNumber 12']);
    assert.deepEqual(lists.pullRequests.loadedList?.items, [pullRequestSummary(13), merged]);
  } finally {
    await f.close();
  }
});

test('the three parts of a background update are asked at once, before any is answered', async () => {
  const f = await boundToFakeForge('parallel-update', { issues: thirtyIssues() });
  try {
    await f.workbench.repositories.sidebar.reportPresence(behind(f.projectId));
    await showList(f.workbench, f.projectId);
    await shownLists(f.workbench, f.projectId, () => f.workbench.repositories.sidebar.fetchNextPage(f.projectId));
    await shownDetail(f.workbench, f.projectId, { item: { kind: 'issue', number: 30 } });
    await f.workbench.repositories.sidebar.recordItemsInView(f.projectId, [2]);
    const from = f.forge.requests.length;
    const answersGiven = f.forge.answersGiven;
    let lists: ForgeLists | undefined;
    const detail = shownDetail(f.workbench, f.projectId, {
      item: { kind: 'issue', number: 30 },
      declare: async () => {
        lists = await shownLists(f.workbench, f.projectId, () =>
          f.workbench.repositories.sidebar.reportPresence(inFront(f.projectId)),
        );
      },
    });
    assert.equal((await detail).ok, true);
    assert.equal(lists?.issues.failedPage, null);
    assert.deepEqual(asked(f.forge, from), ['fetchIssueDetail', 'fetchIssuePage', 'fetchIssuesByNumber 2']);
    assert.deepEqual(
      f.forge.requests.slice(from).map(request => request.answersGivenBefore),
      [answersGiven, answersGiven, answersGiven],
      'no part waits for another to be answered',
    );
  } finally {
    await f.close();
  }
});
