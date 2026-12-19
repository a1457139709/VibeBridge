import test from 'node:test';
import assert from 'node:assert/strict';
import type { ForgeSidebarData } from '../main';
import { type ForgeResult, type RepositoryChoices, DetailItemKind } from '../../forge/contract';
import { type ShownRepositoryChoices, ForgeListTab } from '../contract';
import {
  boundTo,
  detail,
  forge,
  lastOf,
  numbers,
  openNoFilter,
  page,
  pullRequest,
  sidebarData,
} from './support/sidebar-data';

test('only the latest request settles the lists: an answer for a filter no longer shown is dropped', async () => {
  const { data, reads, lists } = sidebarData();
  const first = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  const second = data.showList('alpha', { tab: ForgeListTab.issues, filter: { ...openNoFilter, search: 'x' } });
  assert.equal(lists()?.loading, true);
  reads[1].answer(page([5]));
  await second;
  assert.deepEqual(numbers(lists()), [5]);
  reads[0].answer(page([9]));
  await first;
  assert.deepEqual(numbers(lists()), [5], 'the older answer does not replace the rows');
  assert.equal(lists()?.loading, false);
});

test('a failure after rows keeps them beside it, and the next page that loads clears it', async () => {
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([1]));
  await shown;
  const refreshed = data.refetchListAndOpenDetail('alpha');
  assert.deepEqual(reads[1].query, { filter: openNoFilter, cursor: null });
  reads[1].answer({ ok: false, error: { kind: 'transient', detail: 'HTTP 502' } });
  await refreshed;
  assert.deepEqual(numbers(lists()), [1]);
  assert.deepEqual(lists()?.issues.failed?.error, { kind: 'transient', detail: 'HTTP 502' });
  const again = data.refetchListAndOpenDetail('alpha');
  reads[2].answer(page([2]));
  await again;
  assert.deepEqual(numbers(lists()), [2]);
  assert.equal(lists()?.issues.failed, null);
});

test('an unbound project gets no lists or detail and the forge is asked nothing', async () => {
  const { data, reads, lists, shownDetail } = sidebarData({ unbound: ['alpha'] });
  await data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  await data.showDetail('alpha', { kind: DetailItemKind.issue, number: 3 });
  await data.refetchListAndOpenDetail('alpha');
  assert.deepEqual(reads, []);
  assert.equal(lists(), undefined);
  assert.equal(shownDetail(), undefined);
});

test('the repositories to bind are asked of the project they are shown for', () => {
  const { data, reads } = sidebarData();
  void data.showRepositoryChoices('alpha');
  void data.showRepositoryChoices('beta');
  assert.deepEqual(
    reads.map(read => read.projectId),
    ['alpha', 'beta'],
  );
});

test('the repositories to bind for a deleted project fail before any loading state is shown or the forge is asked', async () => {
  const { data, reads, choices } = sidebarData({ deleted: ['gamma'] });
  await assert.rejects(data.showRepositoryChoices('gamma'), /gamma was deleted/);
  assert.equal(choices('gamma'), undefined);
  assert.deepEqual(reads, []);
});

test('Load more continues the filter of the rows shown, and the cache holds rows for each tab', async () => {
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([9], 'next'));
  await shown;
  const more = data.fetchNextPage('alpha');
  assert.deepEqual(reads[1].query, { filter: openNoFilter, cursor: 'next' });
  reads[1].answer(page([8]));
  await more;
  assert.deepEqual(numbers(lists()), [9, 8]);
  await data.fetchNextPage('alpha');
  assert.equal(reads.length, 2, 'the last page has no more to load');
  const pullRequests = data.showList('alpha', { tab: ForgeListTab.pullRequests, filter: openNoFilter });
  reads[2].answer(page([]));
  await pullRequests;
  assert.deepEqual(numbers(lists()), [9, 8], 'the issues tab keeps its rows while another tab shows');
  assert.deepEqual(lists()?.pullRequests.loaded?.items, []);
});

test("Load more keeps the first page's labels, and a refresh takes the labels of its own first page", async () => {
  const { data, reads, lists } = sidebarData();
  const labelled = (numbers: number[], cursor: string | null, name: string) => {
    const answer = page(numbers, cursor);
    return { ...answer, value: { ...answer.value, labels: [{ name, color: 'ededed' }] } };
  };
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(labelled([9], 'next', 'every label'));
  await shown;
  const more = data.fetchNextPage('alpha');
  reads[1].answer(labelled([8], null, 'first page of labels only'));
  await more;
  assert.deepEqual(lists()?.issues.loaded?.labels, [{ name: 'every label', color: 'ededed' }]);
  const refreshed = data.refetchListAndOpenDetail('alpha');
  reads[2].answer(labelled([9], null, 'read again'));
  await refreshed;
  assert.deepEqual(lists()?.issues.loaded?.labels, [{ name: 'read again', color: 'ededed' }]);
});

test('the repositories a project can bind are read once per call, only the latest read settles, and a failed read carries its reason', async () => {
  const { data, reads, choices } = sidebarData();
  const listed: ForgeResult<RepositoryChoices> = {
    ok: true,
    value: { account: 'octo', repositories: [], origin: null },
  };
  const first = data.showRepositoryChoices('alpha');
  assert.equal(choices(), null, 'null while reading');
  const retried = data.showRepositoryChoices('alpha');
  assert.equal(reads.length, 2);
  reads[1].answer(listed);
  await retried;
  reads[0].answer({ ok: false, error: { kind: 'transient', detail: 'stale' } });
  await first;
  assert.deepEqual(choices(), listed satisfies ShownRepositoryChoices);
  const failing = data.showRepositoryChoices('alpha');
  reads[2].answer({ ok: false, error: { kind: 'transient', detail: 'gh exited' } });
  await failing;
  assert.deepEqual(choices(), { ok: false, error: { kind: 'transient', detail: 'gh exited' } });
});

test('forgetting a project, as a binding change does, drops its lists and choices with the answers still on their way', async () => {
  const { data, reads, events } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  const choices = data.showRepositoryChoices('alpha');
  data.discardProject('alpha');
  const count = events.length;
  reads[0].answer(page([1]));
  reads[1].answer({ ok: true, value: { account: 'octo', repositories: [], origin: null } });
  await Promise.all([shown, choices]);
  assert.equal(events.length, count, 'nothing is pushed for a forgotten project');
  await data.refetchListAndOpenDetail('alpha');
  await data.fetchNextPage('alpha');
  assert.equal(reads.length, 2, 'a list not shown is not read');
});

test('the detail pushes the answer for the item declared, and only the latest declaration settles it', async () => {
  const { data, reads, shownDetail } = sidebarData();
  const first = data.showDetail('alpha', { kind: DetailItemKind.issue, number: 3 });
  const second = data.showDetail('alpha', { kind: DetailItemKind.pullRequest, number: 12 });
  assert.deepEqual(reads[1].item, { kind: 'pullRequest', number: 12 });
  reads[0].answer(detail(3));
  await first;
  assert.equal(shownDetail(), undefined, 'the answer for an item no longer declared is dropped');
  reads[1].answer({ ok: false, error: { kind: 'transient', detail: 'gh exited' } });
  await second;
  assert.deepEqual(shownDetail(), {
    item: { kind: 'pullRequest', number: 12 },
    result: { ok: false, error: { kind: 'transient', detail: 'gh exited' } },
    failed: null,
  });
  const closed = data.showDetail('alpha', { kind: DetailItemKind.issue, number: 4 });
  await data.showDetail('alpha', null);
  reads[2].answer(detail(4));
  await closed;
  assert.equal(shownDetail()?.item.kind, 'pullRequest', 'nothing is pushed for a closed detail');
  await data.refetchListAndOpenDetail('alpha');
  assert.equal(reads.length, 3, 'a closed detail is not reloaded');
  await assert.rejects(
    data.showDetail('alpha', { kind: DetailItemKind.issue, number: 0 }),
    'only a positive number is shown',
  );
});

test('a refresh reloads the first page and the open detail', async () => {
  const { data, reads, lists, shownDetail } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([3]));
  await shown;
  const opened = data.showDetail('alpha', { kind: DetailItemKind.issue, number: 3 });
  reads[1].answer(detail(3, 'Before'));
  await opened;
  const refreshed = data.refetchListAndOpenDetail('alpha');
  assert.deepEqual(
    reads.slice(2).map(({ query, item }) => query ?? item),
    [
      { filter: openNoFilter, cursor: null },
      { kind: 'issue', number: 3 },
    ],
  );
  reads[2].answer(page([3, 4]));
  reads[3].answer(detail(3, 'After'));
  await refreshed;
  assert.deepEqual(numbers(lists()), [3, 4]);
  assert.deepEqual(shownDetail()?.result, detail(3, 'After'));
});

test('hiding the lists or forgetting the project drops the detail with its answer still on its way', async () => {
  const drops = {
    hidden: (data: ForgeSidebarData) => data.reportPresence({ visible: false, foreground: true, projectId: 'alpha' }),
    forgotten: (data: ForgeSidebarData) => data.discardProject('alpha'),
  };
  for (const [name, drop] of Object.entries(drops)) {
    const { data, reads, events } = sidebarData();
    const opened = data.showDetail('alpha', { kind: DetailItemKind.issue, number: 3 });
    await drop(data);
    const count = events.length;
    reads[0].answer(detail(3));
    await opened;
    assert.equal(events.length, count, `nothing is pushed for a detail ${name}`);
    await data.refetchListAndOpenDetail('alpha');
    assert.equal(reads.length, 1, `a detail ${name} is not reloaded`);
  }
});

test('a refresh reloads every page from the first through the one holding the last row shown, and drops rows the filter no longer matches', async () => {
  const { data, reads, readNumber, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([1, 2], 'p2'));
  await shown;
  for (const [index, numbers, cursor] of [
    [1, [3, 4], 'p3'],
    [2, [5, 6], null],
  ] as const) {
    const more = data.fetchNextPage('alpha');
    reads[index].answer(page([...numbers], cursor));
    await more;
  }
  await data.recordItemsInView('alpha', [3, 4]);
  const refreshed = data.refetchListAndOpenDetail('alpha');
  assert.deepEqual(reads[3].query, { filter: openNoFilter, cursor: null });
  reads[3].answer(page([1, 2], 'p2'));
  const second = await readNumber(5);
  assert.deepEqual(second.query, { filter: openNoFilter, cursor: 'p2' });
  assert.deepEqual(numbers(lists()), [1, 2, 3, 4, 5, 6], 'the old rows stay until the reload settles');
  assert.equal(lists()?.loading, true);
  second.answer(page([4], 'p3'));
  await refreshed;
  assert.equal(reads.length, 5, 'no page after the one shown is read');
  assert.deepEqual(numbers(lists()), [1, 2, 4], 'issue 3 no longer matches, and the rows after the page shown go');
  assert.equal(lists()?.issues.loaded?.nextCursor, 'p3', 'Load more continues after the pages reloaded');
  assert.equal(lists()?.loading, false);
});

test('after a background update adds rows, a refresh still reloads through the page holding the last row shown', async () => {
  const { data, reads, readNumber, lists } = sidebarData();
  const behind = { visible: true, foreground: false, projectId: 'alpha' };
  await data.reportPresence(behind);
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([1, 2], 'p2'));
  await shown;
  for (const [index, numbers, cursor] of [
    [1, [3, 4], 'p3'],
    [2, [5, 6], null],
  ] as const) {
    const more = data.fetchNextPage('alpha');
    reads[index].answer(page([...numbers], cursor));
    await more;
  }
  const updated = data.reportPresence({ ...behind, foreground: true });
  reads[3].answer(page([8, 7], 'p2'));
  await updated;
  await data.recordItemsInView('alpha', [5, 6]);
  const refreshed = data.refetchListAndOpenDetail('alpha');
  for (const [count, cursor, answer] of [
    [5, null, page([8, 7], 'p2')],
    [6, 'p2', page([1, 2], 'p3')],
    [7, 'p3', page([3, 4], 'p4')],
    [8, 'p4', page([5, 6], null)],
  ] as const) {
    const read = await readNumber(count);
    assert.deepEqual(read.query, { filter: openNoFilter, cursor }, `page ${count - 4} is reloaded`);
    read.answer(answer);
  }
  await refreshed;
  assert.deepEqual(numbers(lists()), [8, 7, 1, 2, 3, 4, 5, 6], 'the rows shown are reloaded');
});

test('with no rows shown a refresh reloads the first page only', async () => {
  const { data, reads, lists } = sidebarData();
  const shown = data.showList('alpha', { tab: ForgeListTab.issues, filter: openNoFilter });
  reads[0].answer(page([1], 'p2'));
  await shown;
  const more = data.fetchNextPage('alpha');
  reads[1].answer(page([2]));
  await more;
  const refreshed = data.refetchListAndOpenDetail('alpha');
  reads[2].answer(page([1], 'p2'));
  await refreshed;
  assert.equal(reads.length, 3);
  assert.deepEqual(numbers(lists()), [1]);
});

test('a failed reread of the open detail keeps its shown answer beside the failure; with none shown the failure shows', async () => {
  const { data, reads, shownDetail } = sidebarData();
  const item = { kind: 'issue', number: 3 } as const;
  const failure = { kind: 'transient', detail: 'HTTP 502' } as const;
  const failing = data.showDetail('alpha', item);
  reads[0].answer({ ok: false, error: failure });
  await failing;
  assert.deepEqual(
    shownDetail(),
    { item, result: { ok: false, error: failure }, failed: null },
    'nothing is cached to show',
  );
  const opened = data.showDetail('alpha', item);
  reads[1].answer(detail(3, 'Before'));
  await opened;
  const rereads = {
    refresh: () => data.refetchListAndOpenDetail('alpha'),
    'direct action': () => data.refetchChangedItem('alpha', item),
    'reopening the cached detail': () => data.showDetail('alpha', item),
  };
  for (const [reread, start] of Object.entries(rereads)) {
    const settled = start();
    lastOf(reads).answer({ ok: false, error: failure });
    await settled;
    assert.deepEqual(
      shownDetail(),
      { item, result: detail(3, 'Before'), failed: failure },
      `after a failed ${reread} the shown answer stays, and may be stale`,
    );
  }
  const updated = data.refetchListAndOpenDetail('alpha');
  lastOf(reads).answer(detail(3, 'After'));
  await updated;
  assert.deepEqual(shownDetail(), { item, result: detail(3, 'After'), failed: null }, 'the next answer clears it');
});
