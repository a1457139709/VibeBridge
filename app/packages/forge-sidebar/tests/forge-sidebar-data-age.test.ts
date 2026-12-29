import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openNoFilter } from '#test-support/bound-workbench';
import { lastOf } from '#test-support/expected';
import {
  answersTakenIn,
  byNumber,
  detail,
  forge,
  issue,
  page,
  shownIssues,
  sidebarData,
} from './forge-sidebar-fixtures';

const fetchedFirst = '2026-12-02T08:00:00.000Z';
const minute = 60_000;
const atFetchedFirst = (context: TestContext) =>
  context.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse(fetchedFirst) });
const behind = { visible: true, foreground: false, projectId: 'alpha' };
const inFront = { ...behind, foreground: true };
const failedPage = { ok: false, error: { kind: 'transient', detail: 'HTTP 502' } } as const;
const minutesLater = (count: number) => new Date(Date.parse(fetchedFirst) + count * minute).toISOString();

test('a list loaded for the first time was fetched when its answer came', async context => {
  atFetchedFirst(context);
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  context.mock.timers.tick(minute);
  reads[0].answer(page([1]));
  await shown;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(1));
});

test('a refresh fetches the list again when it settles', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  context.mock.timers.tick(3 * minute);
  const refreshed = data.refetchListAndOpenDetail('alpha');
  lastOf(reads).answer(page([1, 2]));
  await refreshed;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(3));
});

test('a background update fetches the list again only when its first page and its listed items in view both read', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [3, 2]);
  await data.recordItemsInView('alpha', [3, 2]);
  const update = async (answer: { page: boolean; listedItems: boolean }) => {
    context.mock.timers.tick(5 * minute);
    await data.reportPresence(behind);
    const updated = data.reportPresence(inFront);
    const [search, listedItems] = reads.slice(-2);
    assert.ok(
      search.query && listedItems.byNumber,
      'the update searches the first page and rereads the listed items in view',
    );
    if (answer.page) search.answer(page([3, 2]));
    else search.answer(failedPage);
    if (answer.listedItems) listedItems.answer(byNumber([issue(3), issue(2)]));
    else listedItems.answer(failedPage);
    await updated;
    return lists()?.issues;
  };
  const searchFailed = await update({ page: false, listedItems: true });
  assert.equal(searchFailed?.loadedList?.fetchedAt, fetchedFirst, 'a failed search keeps when the list was fetched');
  assert.ok(searchFailed?.failedPage, 'and the tab keeps the failure');
  const listedItemsFailed = await update({ page: true, listedItems: false });
  assert.equal(
    listedItemsFailed?.loadedList?.fetchedAt,
    fetchedFirst,
    'a failed reread of the listed items in view keeps it too',
  );
  assert.ok(listedItemsFailed?.failedPage);
  const read = await update({ page: true, listedItems: true });
  assert.equal(read?.loadedList?.fetchedAt, minutesLater(15), 'an update that reads both fetches the list again');
  assert.equal(read?.failedPage, null);
});

test('a background update pushes its settled list once, with its age and failure, whichever read answers first', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, events } = sidebar;
  await shownIssues(sidebar, [3, 2]);
  await data.recordItemsInView('alpha', [3, 2]);
  const answers = [
    { first: 'page', listedItems: byNumber([issue(3), issue(2)]), fetchedAt: minutesLater(5), failed: false },
    { first: 'listedItems', listedItems: byNumber([issue(3), issue(2)]), fetchedAt: minutesLater(10), failed: false },
    { first: 'page', listedItems: failedPage, fetchedAt: minutesLater(10), failed: true },
    { first: 'listedItems', listedItems: failedPage, fetchedAt: minutesLater(10), failed: true },
  ] as const;
  for (const { first, listedItems, fetchedAt, failed } of answers) {
    context.mock.timers.tick(5 * minute);
    await data.reportPresence(behind);
    const count = events.length;
    const updated = data.reportPresence(inFront);
    const [search, byNumberRead] = reads.slice(-2);
    const answerPage = () => search.answer(page([3, 2]));
    const answerListedItems = () => byNumberRead.answer(listedItems);
    if (first === 'page') answerPage();
    else answerListedItems();
    await answersTakenIn();
    if (first === 'page') answerListedItems();
    else answerPage();
    await updated;
    const settled = events
      .slice(count)
      .flatMap(event => (event.kind === 'forgeLists' && !event.lists.loading ? [event.lists.issues] : []));
    assert.deepEqual(
      settled.map(issues => ({ fetchedAt: issues.loadedList?.fetchedAt, failed: !!issues.failedPage })),
      [{ fetchedAt, failed }],
      `the ${first} answering first`,
    );
  }
});

test('a failed refresh keeps when the list was fetched, and a retry that reads fetches it again', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  context.mock.timers.tick(2 * minute);
  const refreshed = data.refetchListAndOpenDetail('alpha');
  lastOf(reads).answer(failedPage);
  await refreshed;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, fetchedFirst, 'a failed refresh keeps it');
  assert.ok(lists()?.issues.failedPage, 'and the tab keeps the failure');
  context.mock.timers.tick(minute);
  const retried = data.refetchListAndOpenDetail('alpha');
  lastOf(reads).answer(page([1]));
  await retried;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(3), 'a retry that reads fetches it again');
  assert.equal(lists()?.issues.failedPage, null, 'and clears the failure');
});

test('loading more and reloading a changed row keep when the list was fetched', async context => {
  atFetchedFirst(context);
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  reads[0].answer(page([2], 'next'));
  await shown;
  context.mock.timers.tick(minute);
  const more = data.fetchNextPage('alpha');
  lastOf(reads).answer(page([1]));
  await more;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, fetchedFirst, 'Load more keeps it');
  const reloaded = data.refetchItemChangedBy('alpha', { kind: 'closeIssue', number: 1, reason: 'completed' });
  assert.deepEqual(lastOf(reads).byNumber, { kind: 'issue', numbers: [1] });
  lastOf(reads).answer(byNumber([{ ...issue(1), state: 'closed', closedAs: 'completed' }]));
  await reloaded;
  assert.equal(lists()?.issues.loadedList?.items[1].state, 'closed');
  assert.equal(lists()?.issues.loadedList?.fetchedAt, fetchedFirst, 'reloading a changed row keeps it');
});

test('each filter carries when its own list was fetched, and the cached view shows its own again', async context => {
  atFetchedFirst(context);
  const { data, reads, lists } = sidebarData();
  const shownOpen = data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  reads[0].answer(page([1]));
  await shownOpen;
  context.mock.timers.tick(2 * minute);
  const searched = { ...openNoFilter, search: 'x' };
  const shownSearch = data.showList('alpha', { tab: 'issues', filter: searched });
  lastOf(reads).answer(page([1]));
  await shownSearch;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(2), 'a new filter brings its own time');
  context.mock.timers.tick(2 * minute);
  const pullRequests = data.showList('alpha', { tab: 'pullRequests', filter: openNoFilter });
  lastOf(reads).answer(page([]));
  await pullRequests;
  assert.equal(lists()?.pullRequests.loadedList?.fetchedAt, minutesLater(4), 'the other tab carries its own');
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(2), 'and leaves the issues their own');
  context.mock.timers.tick(minute);
  void data.showList('alpha', { tab: 'issues', filter: searched });
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(2), 'the cached view is pushed with its time');
});

test('after the binding is forgotten the next load is fetched anew', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [1]);
  data.discardProjectData('alpha');
  context.mock.timers.tick(7 * minute);
  const shown = data.showList('alpha', { tab: 'issues', filter: openNoFilter });
  lastOf(reads).answer(page([1]));
  await shown;
  assert.equal(lists()?.issues.loadedList?.fetchedAt, minutesLater(7));
});

test('rereading a row whose state differs from its open detail keeps when the list was fetched', async context => {
  atFetchedFirst(context);
  const sidebar = sidebarData();
  const { data, reads, lists } = sidebar;
  await shownIssues(sidebar, [3, 2]);
  context.mock.timers.tick(minute);
  const closed = { state: 'closed', closedAs: 'completed' } as const;
  const opened = data.showDetail('alpha', { kind: 'issue', number: 3 });
  lastOf(reads).answer(detail(3, 'Closed', closed));
  await answersTakenIn();
  assert.deepEqual(lastOf(reads).byNumber, { kind: 'issue', numbers: [3] });
  lastOf(reads).answer(byNumber([{ ...issue(3), ...closed }]));
  await opened;
  assert.equal(lists()?.issues.loadedList?.items[0].state, 'closed');
  assert.equal(lists()?.issues.loadedList?.fetchedAt, fetchedFirst);
});
