import test from 'node:test';
import assert from 'node:assert/strict';
import { boundToFakeForge, openNoFilter, showList, shownLists } from './support/bound-workbench';
import { forgeErrors, listedIssue } from './support/fake-forge';

test('the shown list carries the filter that produced it, and Load more appends the next page', async () => {
  const filter = { ...openNoFilter, search: 'Issue' };
  const f = await boundToFakeForge('issue-list-load-more', {
    issues: Array.from({ length: 30 }, (_, index) => listedIssue(index + 1)),
  });
  try {
    const first = (await showList(f.workbench, f.projectId, { filter })).issues.loaded;
    assert.deepEqual([first?.filter, first?.items.length], [filter, 25]);
    const all = (
      await shownLists(f.workbench, f.projectId, () => f.workbench.repositories.sidebar.fetchNextPage(f.projectId))
    ).issues.loaded;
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
      const issues = (await showList(f.workbench, f.projectId)).issues.failed;
      const pulls = (await showList(f.workbench, f.projectId, { tab: 'pullRequests' })).pullRequests.failed;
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
