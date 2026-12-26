import test from 'node:test';
import assert from 'node:assert/strict';
import { type GhIssue, type GhState } from '../../../../tests/fixtures/fake-github.cjs';
import type { ListFilter } from '../../../shared/forge/forge';
import { accountWithBoundRepository, createMemoryGithubForge, firstPageQuery } from './memory-gh';
import { boundToFakeForge, openNoFilter, showList, shownLists } from '../../../../tests/support/bound-workbench';
import { binding, forgeErrors, listedIssue, onDay } from '../../../../tests/support/fake-forge';

const thirtyIssues: GhIssue[] = Array.from({ length: 30 }, (_, index) => ({
  number: index + 1,
  title: `Issue ${index + 1}`,
  state: 'OPEN',
  createdAt: onDay(index),
  labels: [],
}));

async function fetchIssuePage(state: GhState, filter: Partial<ListFilter> = {}) {
  const page = await createMemoryGithubForge(state).forge.fetchIssuePage(binding, firstPageQuery(filter));
  assert.ok(page.ok);
  return page.value;
}

test('an issue row carries its number, title, state, creation time, labels and link, with no parent, sub-issues or blockers', async () => {
  const page = await fetchIssuePage({ ...accountWithBoundRepository, issues: thirtyIssues });
  assert.deepEqual(page.items[0], {
    number: 30,
    title: 'Issue 30',
    state: 'open',
    closedAs: null,
    createdAt: onDay(29),
    labels: [],
    openPrerequisites: [],
    unlistedOpenPrerequisiteCount: 0,
    url: 'https://github.com/octo/tools/issues/30',
    parentNumber: null,
    subIssues: { closed: 0, total: 0, issues: [], unlistedCount: 0 },
  });
});

test('the search, open or closed state and labels all narrow the page, and a closed issue says how it was closed', async () => {
  const bug = { name: 'bug', color: 'd73a4a' },
    ui = { name: 'good first issue', color: '7057ff' };
  const state: GhState = {
    ...accountWithBoundRepository,
    labels: [bug, ui],
    issues: [
      { number: 1, title: 'Sidebar refresh spins forever', state: 'OPEN', createdAt: onDay(1), labels: [bug, ui] },
      { number: 2, title: 'Sidebar width', state: 'OPEN', createdAt: onDay(2), labels: [bug] },
      {
        number: 3,
        title: 'Dispatch menu',
        state: 'CLOSED',
        stateReason: 'NOT_PLANNED',
        createdAt: onDay(3),
        labels: [ui],
      },
      { number: 12, title: 'Tray order', state: 'OPEN', createdAt: onDay(4), labels: [] },
    ],
  };
  const numbers = async (filter: Partial<ListFilter>) =>
    (await fetchIssuePage(state, filter)).items.map(issue => issue.number);
  assert.deepEqual(await numbers({}), [12, 2, 1]);
  assert.deepEqual(await numbers({ search: 'sidebar' }), [2, 1], 'words match titles');
  assert.deepEqual(await numbers({ search: '#12' }), [12], 'a number matches the issue number');
  assert.deepEqual(await numbers({ search: '12' }), [12]);
  assert.deepEqual(await numbers({ labels: ['bug', 'good first issue'] }), [1], 'every chosen label must be present');
  assert.deepEqual(await numbers({ state: 'closed' }), [3]);
  const closed = await fetchIssuePage(state, { state: 'closed' });
  assert.deepEqual(closed.items[0], {
    number: 3,
    title: 'Dispatch menu',
    state: 'closed',
    closedAs: 'notPlanned',
    createdAt: onDay(3),
    labels: [ui],
    openPrerequisites: [],
    unlistedOpenPrerequisiteCount: 0,
    url: 'https://github.com/octo/tools/issues/3',
    parentNumber: null,
    subIssues: { closed: 0, total: 0, issues: [], unlistedCount: 0 },
  });
  assert.deepEqual(closed.labels, [bug, ui], 'the page carries the labels the repository defines');
  assert.deepEqual(closed.counts, { open: 3, closed: 1 });
  const labelled = await fetchIssuePage(state, { labels: ['good first issue'] });
  assert.deepEqual(labelled.counts, { open: 1, closed: 1 }, 'the counts follow the search and labels, not the state');
  assert.equal(closed.nextCursor, null);
});

test("a page carries each issue's parent, its sub-issues with their progress, and only the open issues blocking it", async () => {
  const bug = { name: 'bug', color: 'd73a4a' };
  const page = await fetchIssuePage({
    ...accountWithBoundRepository,
    issues: [
      { number: 1, title: 'Map', state: 'OPEN', createdAt: onDay(1), labels: [] },
      {
        number: 2,
        title: 'Done ticket',
        state: 'CLOSED',
        stateReason: 'COMPLETED',
        createdAt: onDay(2),
        labels: [],
        parent: 1,
      },
      {
        number: 3,
        title: 'Blocked ticket',
        state: 'OPEN',
        createdAt: onDay(3),
        labels: [bug],
        parent: 1,
        blockedBy: [
          2,
          4,
          { path: 'octo/other', number: 7, title: 'Upstream fix', state: 'OPEN' },
          { path: 'octo/other', number: 8, title: 'Old', state: 'CLOSED' },
        ],
      },
      { number: 4, title: 'Blocker', state: 'OPEN', createdAt: onDay(4), labels: [] },
    ],
  });
  const blockers = [
    { path: null, number: 4, title: 'Blocker' },
    { path: 'octo/other', number: 7, title: 'Upstream fix' },
  ];
  assert.deepEqual(
    page.items.map(issue => issue.number),
    [4, 3, 1],
    'the page itself stays flat; the list builds the tree',
  );
  assert.deepEqual(page.items[1], {
    number: 3,
    title: 'Blocked ticket',
    state: 'open',
    closedAs: null,
    createdAt: onDay(3),
    labels: [bug],
    openPrerequisites: blockers,
    unlistedOpenPrerequisiteCount: 0,
    url: 'https://github.com/octo/tools/issues/3',
    parentNumber: 1,
    subIssues: { closed: 0, total: 0, issues: [], unlistedCount: 0 },
  });
  assert.deepEqual(page.items[2].subIssues, {
    closed: 1,
    total: 2,
    unlistedCount: 0,
    issues: [
      {
        number: 2,
        title: 'Done ticket',
        state: 'closed',
        closedAs: 'completed',
        createdAt: onDay(2),
        labels: [],
        openPrerequisites: [],
        unlistedOpenPrerequisiteCount: 0,
      },
      {
        number: 3,
        title: 'Blocked ticket',
        state: 'open',
        closedAs: null,
        createdAt: onDay(3),
        labels: [bug],
        openPrerequisites: blockers,
        unlistedOpenPrerequisiteCount: 0,
      },
    ],
  });
});

test('an issue blocked by more issues than GitHub lists counts the open blockers it did not list', async () => {
  const closedBlockers = Array.from({ length: 20 }, (_, index) => ({
    path: 'octo/other',
    number: index + 1,
    title: `Old ${index + 1}`,
    state: 'CLOSED' as const,
  }));
  const page = await fetchIssuePage({
    ...accountWithBoundRepository,
    issues: [
      {
        number: 1,
        title: 'Long wait',
        state: 'OPEN',
        createdAt: onDay(1),
        labels: [],
        blockedBy: [
          ...closedBlockers,
          { path: 'octo/other', number: 30, title: 'Still open', state: 'OPEN' },
          { path: 'octo/other', number: 31, title: 'Also open', state: 'OPEN' },
        ],
      },
    ],
  });
  assert.deepEqual(
    [page.items[0].openPrerequisites, page.items[0].unlistedOpenPrerequisiteCount],
    [[], 2],
    'closed blockers fill the listed window; the open ones are counted',
  );
});

test('an issue with more sub-issues than GitHub lists counts them all, counts the ones the cap left out, and carries the page that lists them', async () => {
  const foreign = (number: number) => ({
    path: 'octo/other',
    number,
    title: `Upstream ${number}`,
    state: 'OPEN' as const,
  });
  const page = await fetchIssuePage({
    ...accountWithBoundRepository,
    issues: [
      {
        number: 1,
        title: 'Epic',
        state: 'OPEN',
        createdAt: onDay(1),
        labels: [],
        foreignSubIssues: [foreign(7), foreign(8), foreign(9)],
      },
      {
        number: 2,
        title: 'Cross-repository',
        state: 'OPEN',
        createdAt: onDay(2),
        labels: [],
        foreignSubIssues: [foreign(7)],
      },
      ...Array.from({ length: 55 }, (_, index) => ({
        number: 100 + index,
        title: `Part ${index}`,
        state: 'CLOSED' as const,
        createdAt: onDay(0),
        labels: [],
        parent: 1,
      })),
    ],
  });
  const issue = (number: number) => page.items.find(item => item.number === number);
  const epic = issue(1);
  assert.deepEqual(
    [epic?.url, epic?.subIssues.issues.length, epic?.subIssues.total, epic?.subIssues.unlistedCount],
    ['https://github.com/octo/tools/issues/1', 47, 58, 8],
    'sub-issues of another repository fill the cap but are not listed, and do not count as left out',
  );
  assert.deepEqual(
    issue(2)?.subIssues,
    { closed: 0, total: 1, issues: [], unlistedCount: 0 },
    'a list the cap did not cut leaves nothing out',
  );
});

const manyLabels = Array.from({ length: 230 }, (_, index) => ({
  name: `label ${String(index).padStart(3, '0')}`,
  color: 'ededed',
}));

test('a later list page reads no later label page', async () => {
  const { gh, forge } = createMemoryGithubForge({
    ...accountWithBoundRepository,
    labels: manyLabels,
    issues: thirtyIssues,
  });
  const first = await forge.fetchIssuePage(binding, firstPageQuery());
  assert.ok(first.ok);
  const readsOfFirstPage = gh.takeCalls().length;
  const next = await forge.fetchIssuePage(binding, { ...firstPageQuery(), cursor: first.value.nextCursor });
  assert.ok(next.ok);
  assert.deepEqual([readsOfFirstPage, gh.takeCalls().length], [3, 1], 'the first page reads two later label pages');
});

test('a later label page that fails fails the list read', async () => {
  const { forge } = createMemoryGithubForge({
    ...accountWithBoundRepository,
    labels: manyLabels,
    issues: thirtyIssues,
    labelPageFailure: { code: 1, stderr: 'HTTP 502: Bad Gateway (https://api.github.com/graphql)\n' },
  });
  assert.deepEqual(await forge.fetchIssuePage(binding, firstPageQuery()), {
    ok: false,
    error: { kind: 'transient', detail: 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' },
  });
});

test('the shown list carries the filter that produced it, and Load more appends the next page', async () => {
  const filter = { ...openNoFilter, search: 'Issue' };
  const f = await boundToFakeForge('issue-list-load-more', {
    issues: Array.from({ length: 30 }, (_, index) => listedIssue(index + 1)),
  });
  try {
    const first = (await showList(f.workbench, f.projectId, { filter })).issues.loadedList;
    assert.deepEqual([first?.filter, first?.items.length], [filter, 25]);
    const all = (
      await shownLists(f.workbench, f.projectId, () => f.workbench.repositories.sidebar.fetchNextPage(f.projectId))
    ).issues.loadedList;
    assert.deepEqual(
      all?.items.map(issue => issue.number),
      Array.from({ length: 30 }, (_, index) => 30 - index),
    );
    assert.equal(all?.nextCursor, null);
  } finally {
    await f.close();
  }
});

for (const error of forgeErrors)
  test(`a list read the forge fails as ${error.kind} shows that failure, unchanged`, async () => {
    const f = await boundToFakeForge(`issue-list-${error.kind}`, { issues: [listedIssue(1)] });
    try {
      f.forge.fail(error, 'fetchIssuePage', 'fetchPullRequestPage');
      const issues = (await showList(f.workbench, f.projectId)).issues.failedPage;
      const pulls = (await showList(f.workbench, f.projectId, { tab: 'pullRequests' })).pullRequests.failedPage;
      assert.deepEqual(
        [issues, pulls],
        [
          { ok: false, error },
          { ok: false, error },
        ],
      );
    } finally {
      await f.close();
    }
  });
