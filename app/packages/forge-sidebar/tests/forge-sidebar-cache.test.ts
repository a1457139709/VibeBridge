import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPartial } from '@total-typescript/shoehorn';
import type { PullRequestDetail } from '#packages/forge/domain';
import type { ForgeSidebarPresence } from '../protocol';
import { openNoFilter } from '#test-support/bound-workbench';
import { lastOf } from '#test-support/expected';
import { pullRequest } from '#test-support/pull-requests';
import {
  answersTakenIn,
  byNumber,
  detail,
  detailTitle,
  forge,
  issue,
  numbers,
  page,
  shownIssues,
  sidebarData,
} from './forge-sidebar-fixtures';

test('nothing updates while the sidebar is hidden or its window is behind; showing it, returning to the project or bringing the window to the front updates the shown tab', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  await data.reportPresence({ visible: false, foreground: true, projectId: 'alpha' });
  await data.reportPresence({ visible: true, foreground: false, projectId: 'alpha' });
  await data.reportPresence({ visible: false, foreground: false, projectId: 'alpha' });
  assert.equal(reads.length, 1, 'no update while hidden or behind');
  const shownAlpha: ForgeSidebarPresence = { visible: true, foreground: true, projectId: 'alpha' };
  const steps: [trigger: string, before: () => Promise<unknown>][] = [
    ['the sidebar shows', async () => {}],
    ['the window is back in front', () => data.reportPresence({ ...shownAlpha, foreground: false })],
    ['the sidebar returns to the project', () => shownIssues(sidebar, [7], 'beta')],
  ];
  for (const [trigger, before] of steps) {
    await before();
    const count: number = reads.length;
    const updated = data.reportPresence(shownAlpha);
    assert.deepEqual(
      reads.slice(count).map(read => [read.projectId, read.query]),
      [['alpha', { filter: openNoFilter, cursor: null }]],
      `the first page updates once ${trigger}`,
    );
    assert.deepEqual([numbers(lists()), lists()?.loading], [[1], true], 'the cached rows show meanwhile');
    lastOf(reads).answer(page([1]));
    await updated;
  }
  const before = reads.length;
  await data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  assert.equal(reads.length, before, 'the same presence again asks nothing');
});

test('an update reported while the first page is still loading joins it', async () => {
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  const updated = data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  assert.equal(reads.length, 1);
  reads[0].answer(page([1]));
  await Promise.all([shown, updated]);
  assert.deepEqual(numbers(lists()), [1]);
});

test('a failed update leaves the cached rows beside the failure, and is not retried', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  await data.reportPresence({ visible: true, foreground: false, projectId: 'alpha' });
  const updated = data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  reads[1].answer({ ok: false, error: { kind: 'transient', detail: 'HTTP 502' } });
  await updated;
  assert.deepEqual(numbers(lists()), [1]);
  assert.deepEqual(lists()?.issues.failedPage?.error, { kind: 'transient', detail: 'HTTP 502' });
  assert.equal(reads.length, 2, 'nothing retries the failed update');
});

test('forgetting a project, as a binding change does, drops its cached rows and details, and a read on its way for the old binding is not cached', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists, shownDetail, events } = sidebar;
  await shownIssues(sidebar, [1]);
  const opened = data.showDetail('alpha', { kind: 'issue', number: 1 });
  reads[1].answer(detail(1, 'Old repository'));
  await opened;
  const reloading = data.refetchItemChangedBy('alpha', { kind: 'closeIssue', number: 1, reason: 'completed' });
  data.discardProjectData('alpha');
  reads[2].answer(detail(1, 'Old repository again'));
  reads[3].answer(byNumber([{ ...issue(1), title: 'Old repository again' }]));
  await reloading;
  const count = events.length;
  void data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  assert.equal(lists()?.issues.loadedList, null, 'no rows of the old repository show');
  void data.showDetail('alpha', { kind: 'issue', number: 1 });
  assert.equal(
    events.slice(count).some(event => event.kind === 'forgeDetail'),
    false,
    'no detail of the old repository shows',
  );
  assert.equal(detailTitle(shownDetail()), 'Old repository');
});

test('a direct action on an item reads its row by number and its open detail, and its row shows the new state where it was', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists, shownDetail } = sidebar;
  await shownIssues(sidebar, [4, 3, 2]);
  const opened = data.showDetail('alpha', { kind: 'issue', number: 3 });
  reads[1].answer(detail(3, 'Open'));
  await opened;
  const reloaded = data.refetchItemChangedBy('alpha', { kind: 'closeIssue', number: 3, reason: 'completed' });
  assert.deepEqual(
    reads.slice(2).map(({ query, item, byNumber }) => query ?? item ?? byNumber),
    [
      { kind: 'issue', number: 3 },
      { kind: 'issue', numbers: [3] },
    ],
    'no page is read; the detail and the row are asked at once',
  );
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  reads[2].answer(detail(3, 'Closed', closed));
  reads[3].answer(byNumber([{ ...issue(3), title: 'Closed', ...closed }]));
  await reloaded;
  assert.equal(detailTitle(shownDetail()), 'Closed');
  assert.deepEqual(
    lists()?.issues.loadedList?.items.map(({ number, title, state, closedAs }) => ({ number, title, state, closedAs })),
    [
      { number: 4, title: 'Issue 4', state: 'open', closedAs: null },
      { number: 3, title: 'Closed', state: 'closed', closedAs: 'completed' },
      { number: 2, title: 'Issue 2', state: 'open', closedAs: null },
    ],
    'the row no longer open stays in place with its new state',
  );
  const closedUnopened = data.refetchItemChangedBy('alpha', { kind: 'closeIssue', number: 2, reason: 'completed' });
  assert.deepEqual(
    reads.slice(4).map(({ item, byNumber }) => item ?? byNumber),
    [{ kind: 'issue', numbers: [2] }],
    'an item not open in the detail has only its row read',
  );
  reads[4].answer(byNumber([{ ...issue(2), title: 'Closed unopened' }]));
  await closedUnopened;
  assert.equal(detailTitle(shownDetail()), 'Closed', 'the open detail stays on its item');
  assert.equal(lists()?.issues.loadedList?.items[2].title, 'Closed unopened');
});

test('a changed row that cannot be read again stays as it was beside the failure', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [4, 3]);
  const failure = { kind: 'transient', detail: 'HTTP 502' } as const;
  const reloaded = data.refetchItemChangedBy('alpha', { kind: 'closeIssue', number: 3, reason: 'completed' });
  lastOf(reads).answer({ ok: false, error: failure });
  await reloaded;
  assert.deepEqual(numbers(lists()), [4, 3]);
  assert.deepEqual(lists()?.issues.failedPage?.error, failure);
});

test('an open detail whose state differs from its row reads that row by number once, and the row shows the new state where it was', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [4, 3, 2]);
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  const opened = data.showDetail('alpha', { kind: 'issue', number: 3 });
  reads[1].answer(detail(3, 'Closed', closed));
  await answersTakenIn();
  assert.deepEqual(
    reads.slice(2).map(({ query, item, byNumber }) => query ?? item ?? byNumber),
    [{ kind: 'issue', numbers: [3] }],
    'only the row is read, by its number',
  );
  reads[2].answer(byNumber([{ ...issue(3), title: 'Closed', ...closed }]));
  await opened;
  assert.deepEqual(
    lists()?.issues.loadedList?.items.map(({ number, state, closedAs }) => ({ number, state, closedAs })),
    [
      { number: 4, state: 'open', closedAs: null },
      { number: 3, state: 'closed', closedAs: 'completed' },
      { number: 2, state: 'open', closedAs: null },
    ],
    'the row no longer open stays in place with its new state',
  );
  assert.equal(reads.length, 3);
});

test('an open pull request detail whose state differs from its row reads that row by number once, and the row shows the new state where it was', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  void data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  const shown = data.showList('alpha', { tab: 'pullRequests', filter: openNoFilter });
  lastOf(reads).answer({ ok: true, value: { ...page([]).value, items: [pullRequest(8), pullRequest(7)] } });
  await shown;
  const opened = data.showDetail('alpha', { kind: 'pullRequest', number: 8 });
  lastOf(reads).answer({ ok: true, value: fromPartial<PullRequestDetail>({ number: 8, state: 'merged' }) });
  await answersTakenIn();
  assert.deepEqual(
    lastOf(reads).byNumber,
    { kind: 'pullRequest', numbers: [8] },
    'only the row is read, by its number',
  );
  lastOf(reads).answer({ ok: true, value: [{ ...pullRequest(8), state: 'merged' }] });
  await opened;
  assert.deepEqual(
    lists()?.pullRequests.loadedList?.items.map(({ number, state }) => ({ number, state })),
    [
      { number: 8, state: 'merged' },
      { number: 7, state: 'open' },
    ],
  );
  assert.equal(reads.length, 3);
});

test('a background update that reads a visible row by number does not read it again when the open detail differs from it', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [3, 2]);
  await data.recordItemsInView('alpha', [3, 2]);
  const opened = data.showDetail('alpha', { kind: 'issue', number: 3 });
  lastOf(reads).answer(detail(3));
  await opened;
  const count = reads.length;
  await data.reportPresence({ visible: true, foreground: false, projectId: 'alpha' });
  const updated = data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  await answersTakenIn();
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  const update = reads.slice(count);
  update.find(read => read.query)?.answer(page([3, 2]));
  update.find(read => read.item)?.answer(detail(3, 'Closed', closed));
  update.find(read => read.byNumber)?.answer(byNumber([{ ...issue(3), ...closed }, issue(2)]));
  await answersTakenIn();
  assert.deepEqual(
    reads.slice(count).flatMap(read => read.byNumber ?? []),
    [{ kind: 'issue', numbers: [3, 2] }],
    'the row is read by number once',
  );
  await updated;
  assert.equal(lists()?.issues.loadedList?.items[0].state, 'closed');
});

test('a refresh reads the open detail and the list again and no row by number, even when the detail differs from its row', async () => {
  const sidebar = sidebarData();
  const { data, reads } = sidebar;
  await shownIssues(sidebar, [3, 2]);
  const opened = data.showDetail('alpha', { kind: 'issue', number: 3 });
  lastOf(reads).answer(detail(3));
  await opened;
  const count = reads.length;
  const refreshed = data.refetchListAndOpenDetail('alpha');
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  reads
    .slice(count)
    .find(read => read.item)
    ?.answer(detail(3, 'Closed', closed));
  await answersTakenIn();
  reads
    .slice(count)
    .find(read => read.query)
    ?.answer(page([3, 2]));
  await answersTakenIn();
  assert.deepEqual(
    reads.slice(count).map(({ query, item, byNumber }) => query ?? item ?? byNumber),
    [
      { filter: openNoFilter, cursor: null },
      { kind: 'issue', number: 3 },
    ],
  );
  await refreshed;
});

test('an open detail reads no row when its state matches the row or its row is not loaded', async () => {
  const sidebar = sidebarData();
  const { data, reads } = sidebar;
  await shownIssues(sidebar, [4, 3]);
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  const opens = [
    { why: 'state matches', number: 3, answer: detail(3) },
    { why: 'row not loaded', number: 9, answer: detail(9, 'Closed', closed) },
  ];
  for (const { why, number, answer } of opens) {
    const count = reads.length;
    const opened = data.showDetail('alpha', { kind: 'issue', number });
    lastOf(reads).answer(answer);
    await opened;
    await answersTakenIn();
    assert.equal(reads.length, count + 1, `only the detail is read when the ${why}`);
  }
});

test('an open detail reads no row when the other tab shows, even when its state differs from the row', async () => {
  const sidebar = sidebarData();
  const { data, reads } = sidebar;
  await shownIssues(sidebar, [4, 3]);
  const shown = data.showList('alpha', { tab: 'pullRequests', filter: openNoFilter });
  lastOf(reads).answer(page([]));
  await shown;
  const count = reads.length;
  const opened = data.showDetail('alpha', { kind: 'issue', number: 4 });
  lastOf(reads).answer(detail(4, 'Closed', { state: 'closed', closedAs: 'completed' }));
  await opened;
  await answersTakenIn();
  assert.equal(reads.length, count + 1);
});

test('showing the sidebar again pushes the cached rows at once, then updates the first page in place', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [3, 2, 1]);
  await data.reportPresence({ visible: false, foreground: true, projectId: 'alpha' });
  const updated = data.reportPresence({ visible: true, foreground: true, projectId: 'alpha' });
  void data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  assert.deepEqual(numbers(lists()), [3, 2, 1], 'the cache shows before the forge answers');
  assert.equal(lists()?.loading, true);
  assert.deepEqual(
    reads.slice(1).map(read => read.query),
    [{ filter: openNoFilter, cursor: null }],
    'one background read of the first page',
  );
  reads[1].answer({
    ok: true,
    value: { ...page([4, 3, 1]).value, items: [issue(4), { ...issue(3), title: 'Renamed' }, issue(1)] },
  });
  await updated;
  assert.deepEqual(numbers(lists()), [4, 3, 2, 1], 'a new row joins where the forge lists it; one gone stays in place');
  assert.equal(lists()?.issues.loadedList?.items[1].title, 'Renamed');
  assert.equal(lists()?.loading, false);
});

test('the lists of the 5 projects shown last are cached; showing a sixth drops those shown longest ago', async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  for (const projectId of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) await shownIssues(sidebar, [1], projectId);
  const count = reads.length;
  void data.showList('p2', { tab: 'issues', filter: openNoFilter });
  assert.deepEqual(numbers(lists('p2')), [1], 'a cached project shows its rows at once');
  void data.showList('p1', { tab: 'issues', filter: openNoFilter });
  assert.deepEqual(lists('p1')?.issues.loadedList, null, 'the project shown longest ago starts empty');
  assert.deepEqual(
    reads.slice(count).map(read => read.projectId),
    ['p1'],
    'only the dropped project reads its first page',
  );
});

test('a project whose lists were dropped for a sixth updates afresh once shown again, not joining its update from before', async () => {
  const sidebar = sidebarData();
  const { data, reads } = sidebar;
  const behind = { visible: true, foreground: false, projectId: 'p1' };
  await shownIssues(sidebar, [1], 'p1');
  await data.reportPresence(behind);
  void data.reportPresence({ ...behind, foreground: true });
  for (const projectId of ['p2', 'p3', 'p4', 'p5', 'p6']) await shownIssues(sidebar, [1], projectId);
  await shownIssues(sidebar, [1], 'p1');
  await data.reportPresence(behind);
  const count = reads.length;
  const updated = data.reportPresence({ ...behind, foreground: true });
  assert.deepEqual(
    reads.slice(count).map(read => [read.projectId, read.query]),
    [['p1', { filter: openNoFilter, cursor: null }]],
    'the update reads its first page',
  );
  lastOf(reads).answer(page([1]));
  await updated;
});

test("the cache holds each tab's rows for its latest filter only, and switching to a cached tab shows them at once while they update", async () => {
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  const pullRequests = data.showList('alpha', { tab: 'pullRequests', filter: openNoFilter });
  reads[1].answer(page([]));
  await pullRequests;
  const searched = data.showList('alpha', { tab: 'issues', filter: { ...openNoFilter, search: 'x' } });
  reads[2].answer(page([5]));
  await searched;
  void data.showList('alpha', { tab: 'pullRequests', filter: openNoFilter });
  assert.deepEqual(
    [lists()?.pullRequests.loadedList?.items, lists()?.loading],
    [[], true],
    'cached rows show while updating',
  );
  assert.deepEqual(reads[3].query, { filter: openNoFilter, cursor: null });
  reads[3].answer(page([]));
  void data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  assert.deepEqual(
    reads[4].query,
    { filter: openNoFilter, cursor: null },
    'an earlier filter of the tab is not cached',
  );
  assert.deepEqual(numbers(lists()), [5], 'the rows of the latest filter show until the first page answers');
});

test('the 50 details used last are cached across projects: a cached one shows at once when opened, then updates', async () => {
  const { data, reads, shownDetail } = sidebarData();
  for (let number = 1; number <= 51; number++) {
    const opened = data.showDetail(number % 2 ? 'alpha' : 'beta', { kind: 'issue', number });
    lastOf(reads).answer(detail(number, `Cached ${number}`));
    await opened;
  }
  const count = reads.length;
  void data.showDetail('beta', { kind: 'issue', number: 2 });
  assert.equal(detailTitle(shownDetail('beta')), 'Cached 2', 'a cached detail shows before the forge answers');
  assert.deepEqual(reads[count].item, { kind: 'issue', number: 2 }, 'and is read again');
  void data.showDetail('alpha', { kind: 'issue', number: 1 });
  assert.equal(detailTitle(shownDetail('alpha')), 'Cached 51', 'the detail used longest ago is not cached');
});
