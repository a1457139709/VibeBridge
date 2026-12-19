import test from 'node:test';
import assert from 'node:assert/strict';
import { boundToFakeForge, issueDetail, pullRequestDetail } from './support/bound-workbench';
import { forgeErrors, listedIssue, pullRequestSummary } from './support/fake-forge';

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
