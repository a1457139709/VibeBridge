import test from 'node:test';
import assert from 'node:assert/strict';
import { type GhPullRequest, type GhState } from './fixtures/fake-github.cjs';
import type { ListFilter } from '../app/shared/forge/forge';
import { createMemoryGithubForge, day, firstPage, tools, toolsAccount } from './support/memory-gh';

async function fetchPullRequestPage(state: GhState, filter: Partial<ListFilter> = {}) {
  const page = await createMemoryGithubForge(state).forge.fetchPullRequestPage(tools, firstPage(filter));
  assert.ok(page.ok);
  return page.value;
}

test('a pull request page holds 25 pull requests, newest first, shaped as rows, and lists no issues', async () => {
  const thirty: GhPullRequest[] = Array.from({ length: 30 }, (_, index) => ({
    number: index + 1,
    title: `Change ${index + 1}`,
    state: 'OPEN',
    createdAt: day(index),
    author: 'octo',
    labels: [],
  }));
  const first = await fetchPullRequestPage({
    ...toolsAccount,
    pullRequests: thirty,
    issues: [{ number: 31, title: 'Not a change', state: 'OPEN', createdAt: day(40), labels: [] }],
  });
  assert.deepEqual(
    first.items.map(item => item.number),
    Array.from({ length: 25 }, (_, index) => 30 - index),
    'issues are not listed',
  );
  assert.deepEqual(first.items[0], {
    number: 30,
    title: 'Change 30',
    state: 'open',
    createdAt: day(29),
    author: 'octo',
    checks: 'none',
    labels: [],
  });
  assert.ok(first.nextCursor);
});

test('a pull request is open, draft, merged or closed with its checks conclusion, and Closed lists merged ones too', async () => {
  const bug = { name: 'bug', color: 'd73a4a' },
    docs = { name: 'docs', color: '0075ca' };
  const state: GhState = {
    ...toolsAccount,
    labels: [bug, docs],
    pullRequests: [
      {
        number: 1,
        title: 'Fix sidebar refresh',
        state: 'OPEN',
        createdAt: day(1),
        author: 'octo',
        labels: [bug],
        checks: 'SUCCESS',
      },
      {
        number: 2,
        title: 'Draft tray order',
        state: 'OPEN',
        isDraft: true,
        createdAt: day(2),
        author: 'mona',
        labels: [],
        checks: 'PENDING',
      },
      {
        number: 3,
        title: 'Sidebar width',
        state: 'MERGED',
        createdAt: day(3),
        author: 'octo',
        labels: [bug, docs],
        checks: 'FAILURE',
      },
      {
        number: 4,
        title: 'Dropped idea',
        state: 'CLOSED',
        createdAt: day(4),
        author: null,
        labels: [],
        checks: 'ERROR',
      },
      {
        number: 12,
        title: 'Expected check',
        state: 'OPEN',
        createdAt: day(5),
        author: 'octo',
        labels: [],
        checks: 'EXPECTED',
      },
    ],
  };
  const list = (filter: Partial<ListFilter>) => fetchPullRequestPage(state, filter);
  const open = await list({});
  assert.deepEqual(open.items, [
    {
      number: 12,
      title: 'Expected check',
      state: 'open',
      createdAt: day(5),
      author: 'octo',
      checks: 'pending',
      labels: [],
    },
    {
      number: 2,
      title: 'Draft tray order',
      state: 'draft',
      createdAt: day(2),
      author: 'mona',
      checks: 'pending',
      labels: [],
    },
    {
      number: 1,
      title: 'Fix sidebar refresh',
      state: 'open',
      createdAt: day(1),
      author: 'octo',
      checks: 'passed',
      labels: [bug],
    },
  ]);
  assert.deepEqual(open.labels, [bug, docs], 'the page carries the labels the repository defines');
  assert.deepEqual(open.counts, { open: 3, closed: 2 }, 'closed counts merged ones');
  const closed = await list({ state: 'closed' });
  assert.deepEqual(closed.items, [
    {
      number: 4,
      title: 'Dropped idea',
      state: 'closed',
      createdAt: day(4),
      author: null,
      checks: 'failed',
      labels: [],
    },
    {
      number: 3,
      title: 'Sidebar width',
      state: 'merged',
      createdAt: day(3),
      author: 'octo',
      checks: 'failed',
      labels: [bug, docs],
    },
  ]);
  assert.deepEqual(
    (await list({ search: 'sidebar' })).items.map(item => item.number),
    [1],
    'words match titles',
  );
  assert.deepEqual(
    (await list({ search: '#12' })).items.map(item => item.number),
    [12],
    'a number matches the pull request number',
  );
  const labelled = await list({ state: 'closed', labels: ['bug', 'docs'] });
  assert.deepEqual(
    labelled.items.map(item => item.number),
    [3],
    'every chosen label must be present',
  );
  assert.deepEqual(labelled.counts, { open: 0, closed: 1 });
});
