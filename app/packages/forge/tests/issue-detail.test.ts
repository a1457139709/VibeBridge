import test from 'node:test';
import assert from 'node:assert/strict';
import { type GhIssue } from '../../../../tests/fixtures/fake-github.cjs';
import { accountWithBoundRepository, createMemoryGithubForge } from './memory-gh';
import { boundToFakeForge, issueDetail, pullRequestDetail } from '../../../../tests/support/bound-workbench';
import { binding, forgeErrors, listedIssue, pullRequestSummary, onDay } from '../../../../tests/support/fake-forge';
import type { PullRequestReference } from '../../../shared/forge/forge';

const issueUrl = (n: number) => `https://github.com/octo/tools/issues/${n}`;
const bug = { name: 'bug', color: 'd73a4a' };
const plain = (number: number, extra: Partial<GhIssue> = {}): GhIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'OPEN',
  createdAt: onDay(number),
  labels: [],
  ...extra,
});

test('an issue detail carries the forge-rendered body and comments with their authors, and the assignees and comment count', async () => {
  const { forge } = createMemoryGithubForge({
    ...accountWithBoundRepository,
    issues: [
      plain(7, {
        title: 'Issue detail',
        state: 'CLOSED',
        stateReason: 'COMPLETED',
        labels: [bug],
        author: 'mona',
        assignees: ['octo', 'hubot'],
        bodyHTML: '<p>Read <a href="https://github.com/octo/tools/issues/3">#3</a> first.</p>',
        comments: [
          { author: 'hubot', createdAt: onDay(8), bodyHTML: '<p>Resolution: overlay by default.</p>' },
          { author: null, createdAt: onDay(9), bodyHTML: '<p>From a deleted account.</p>' },
        ],
      }),
    ],
  });
  const result = await forge.fetchIssueDetail(binding, 7);
  assert.ok(result.ok);
  const { value: issue } = result;
  assert.deepEqual(
    {
      ...issue,
      parent: undefined,
      subIssues: undefined,
      subIssueProgress: undefined,
      prerequisites: undefined,
      prerequisiteCount: undefined,
      followUps: undefined,
      followUpCount: undefined,
      closingPullRequests: undefined,
      canWrite: undefined,
    },
    {
      number: 7,
      title: 'Issue detail',
      state: 'closed',
      closedAs: 'completed',
      createdAt: onDay(7),
      labels: [bug],
      url: issueUrl(7),
      author: 'mona',
      assignees: ['octo', 'hubot'],
      body: '<p>Read <a href="https://github.com/octo/tools/issues/3">#3</a> first.</p>',
      comments: [
        { author: 'hubot', createdAt: onDay(8), html: '<p>Resolution: overlay by default.</p>' },
        { author: null, createdAt: onDay(9), html: '<p>From a deleted account.</p>' },
      ],
      commentCount: 2,
      links: {
        issuePrefix: 'https://github.com/octo/tools/issues/',
        pullRequestPrefix: 'https://github.com/octo/tools/pull/',
      },
      parent: undefined,
      subIssues: undefined,
      subIssueProgress: undefined,
      prerequisites: undefined,
      prerequisiteCount: undefined,
      followUps: undefined,
      followUpCount: undefined,
      closingPullRequests: undefined,
      canWrite: undefined,
    },
  );
});

test("an issue detail names its parent with its sub-issues, its own sub-issues in the forge's order with their blockers, its blockers, what it blocks, and the pull requests that close it", async () => {
  const { forge } = createMemoryGithubForge({
    ...accountWithBoundRepository,
    issues: [
      plain(1, { title: 'Spec' }),
      plain(2, { title: 'Blocker', blockedBy: [] }),
      plain(5, {
        title: 'Detail',
        parent: 1,
        blockedBy: [2, 3, { path: 'octo/other', number: 9, title: 'Elsewhere', state: 'OPEN' }],
        closedBy: [40, 41, 42, 43],
      }),
      plain(3, { title: 'Closed blocker', state: 'CLOSED', stateReason: 'NOT_PLANNED' }),
      plain(6, {
        title: 'Earlier sub-issue',
        parent: 5,
        blockedBy: [5, 3, { path: 'octo/other', number: 9, title: 'Elsewhere', state: 'OPEN' }],
      }),
      plain(9, { title: 'Later sub-issue', parent: 5 }),
      plain(4, { title: 'Sibling', parent: 1, blockedBy: [5] }),
    ],
    pullRequests: [
      { number: 40, title: 'Open with checks', state: 'OPEN', checks: 'SUCCESS' },
      { number: 41, title: 'Draft, checks running', state: 'OPEN', isDraft: true, checks: 'PENDING' },
      { number: 42, title: 'Merged, checks failed', state: 'MERGED', checks: 'ERROR' },
      { number: 43, title: 'Closed without checks', state: 'CLOSED', checks: null },
    ],
  });
  const result = await forge.fetchIssueDetail(binding, 5);
  assert.ok(result.ok);
  const ref = (number: number, title: string, closedAs: 'notPlanned' | null = null) => ({
    number,
    title,
    state: closedAs ? 'closed' : 'open',
    closedAs,
    url: issueUrl(number),
  });
  assert.deepEqual(
    result.value.parent,
    {
      ...ref(1, 'Spec'),
      progress: { closed: 0, total: 2 },
      subIssues: [
        {
          ...ref(4, 'Sibling'),
          path: null,
          prerequisites: [{ path: null, number: 5, title: 'Detail', state: 'open' }],
          unlistedOpenPrerequisiteCount: 0,
        },
        {
          ...ref(5, 'Detail'),
          path: null,
          prerequisites: [
            { path: null, number: 2, title: 'Blocker', state: 'open' },
            { path: null, number: 3, title: 'Closed blocker', state: 'closed' },
            { path: 'octo/other', number: 9, title: 'Elsewhere', state: 'open' },
          ],
          unlistedOpenPrerequisiteCount: 0,
        },
      ],
    },
    "the parent carries its own sub-issue progress and its sub-issues in the forge's order with their blockers",
  );
  assert.deepEqual(result.value.subIssues, [
    { ...ref(9, 'Later sub-issue'), path: null, prerequisites: [], unlistedOpenPrerequisiteCount: 0 },
    {
      ...ref(6, 'Earlier sub-issue'),
      path: null,
      prerequisites: [
        { path: null, number: 5, title: 'Detail', state: 'open' },
        { path: null, number: 3, title: 'Closed blocker', state: 'closed' },
        { path: 'octo/other', number: 9, title: 'Elsewhere', state: 'open' },
      ],
      unlistedOpenPrerequisiteCount: 0,
    },
  ]);
  assert.deepEqual(result.value.prerequisites, [
    { ...ref(2, 'Blocker'), path: null },
    { ...ref(3, 'Closed blocker', 'notPlanned'), path: null },
    {
      number: 9,
      title: 'Elsewhere',
      state: 'open',
      closedAs: null,
      url: 'https://github.com/octo/other/issues/9',
      path: 'octo/other',
    },
  ]);
  assert.deepEqual(result.value.followUps, [
    { ...ref(6, 'Earlier sub-issue'), path: null },
    { ...ref(4, 'Sibling'), path: null },
  ]);
  assert.deepEqual([result.value.prerequisiteCount, result.value.followUpCount], [3, 2]);
  const pull = (reference: Omit<PullRequestReference, 'url'>): PullRequestReference => ({
    ...reference,
    url: `https://github.com/octo/tools/pull/${reference.number}`,
  });
  assert.deepEqual(result.value.closingPullRequests, [
    pull({ number: 40, title: 'Open with checks', state: 'open', checks: 'passed' }),
    pull({ number: 41, title: 'Draft, checks running', state: 'draft', checks: 'pending' }),
    pull({ number: 42, title: 'Merged, checks failed', state: 'merged', checks: 'failed' }),
    pull({ number: 43, title: 'Closed without checks', state: 'closed', checks: 'none' }),
  ]);
  const root = await forge.fetchIssueDetail(binding, 1);
  assert.ok(root.ok);
  assert.equal(root.value.parent, null);
  assert.deepEqual(root.value.closingPullRequests, []);
});

test("a long issue detail holds the latest 100 comments, the first 50 of its blockers, of the issues it blocks, of its sub-issues and their blockers, and of its parent's sub-issues, and GitHub's counts of them", async () => {
  const { forge } = createMemoryGithubForge({
    ...accountWithBoundRepository,
    issues: [
      plain(1, {
        blockedBy: Array.from({ length: 53 }, (_, index) => ({
          path: 'octo/other',
          number: index + 1,
          title: `Blocker ${index + 1}`,
          state: 'OPEN' as const,
        })),
        comments: Array.from({ length: 120 }, (_, index) => ({
          author: 'hubot',
          createdAt: onDay(index),
          bodyHTML: `<p>Comment ${index}.</p>`,
        })),
      }),
      ...Array.from({ length: 55 }, (_, index) =>
        plain(
          100 + index,
          index % 5
            ? { parent: 1, blockedBy: [1] }
            : { parent: 1, blockedBy: [1], state: 'CLOSED', stateReason: 'COMPLETED' },
        ),
      ),
      plain(200, {
        parent: 1,
        blockedBy: Array.from({ length: 53 }, (_, index) => ({
          path: 'octo/other',
          number: index + 1,
          title: `Blocker ${index + 1}`,
          state: index % 2 ? 'OPEN' : 'CLOSED',
        })),
      }),
    ],
  });
  const result = await forge.fetchIssueDetail(binding, 1);
  assert.ok(result.ok);
  const {
    comments,
    commentCount,
    subIssues,
    subIssueProgress,
    prerequisites,
    prerequisiteCount,
    followUps,
    followUpCount,
  } = result.value;
  assert.deepEqual(
    [prerequisites.length, prerequisiteCount, followUps.length, followUpCount],
    [50, 53, 50, 55],
    'its blockers and the issues it blocks are listed to 50, with the forge totals',
  );
  assert.deepEqual(
    [comments.length, comments[0].html, comments.at(-1)?.html, commentCount],
    [100, '<p>Comment 20.</p>', '<p>Comment 119.</p>', 120],
  );
  assert.deepEqual([subIssues.length, subIssueProgress], [50, { closed: 11, total: 56 }]);
  const crowded = subIssues.find(sub => sub.number === 200);
  assert.deepEqual(
    [crowded?.prerequisites.length, crowded?.unlistedOpenPrerequisiteCount],
    [50, 1],
    'as on list rows, only the open blockers past the listed ones count as unlisted',
  );
  const sibling = await forge.fetchIssueDetail(binding, 200);
  assert.ok(sibling.ok);
  assert.deepEqual(
    [sibling.value.parent?.subIssues.length, sibling.value.parent?.progress],
    [50, { closed: 11, total: 56 }],
    'the parent lists its first 50 sub-issues and counts them all',
  );
});

test('a missing issue fails as inaccessible with the forge text and the signed-in account', async () => {
  const { forge } = createMemoryGithubForge({ ...accountWithBoundRepository, issues: [plain(1)] });
  assert.deepEqual(await forge.fetchIssueDetail(binding, 99), {
    ok: false,
    error: {
      kind: 'inaccessible',
      detail: 'GraphQL: Could not resolve to an Issue with the number of 99. (repository.issue)',
      account: 'octo',
    },
  });
});

for (const error of forgeErrors)
  test(`a detail read the forge fails as ${error.kind} shows that failure, unchanged`, async () => {
    const f = await boundToFakeForge(`detail-${error.kind}`, {
      issues: [listedIssue(1)],
      pullRequests: [pullRequestSummary(2)],
    });
    try {
      f.forge.fail(error, 'fetchIssueDetail', 'fetchPullRequestDetail');
      assert.deepEqual(
        [await issueDetail(f.workbench, f.projectId, 1), await pullRequestDetail(f.workbench, f.projectId, 2)],
        [
          { ok: false, error },
          { ok: false, error },
        ],
      );
    } finally {
      await f.close();
    }
  });

test('a detail of an item number that is not positive is refused without asking the forge', async () => {
  const f = await boundToFakeForge('detail-not-positive', { issues: [listedIssue(1)] });
  try {
    const asked = f.forge.requests.length;
    await assert.rejects(issueDetail(f.workbench, f.projectId, 0));
    await assert.rejects(pullRequestDetail(f.workbench, f.projectId, -1));
    assert.equal(f.forge.requests.length, asked);
  } finally {
    await f.close();
  }
});
