import test from 'node:test';
import assert from 'node:assert/strict';
import { isIssueDetail } from '../app/shared/forge/sidebar-data';
import type { ForgeLists } from '../app/shared/forge/sidebar-data';
import type { DirectAction } from '../app/shared/forge/forge';
import {
  boundToFakeForge,
  issueDetail,
  pullRequestDetail,
  shownDetail,
  shownLists,
  showList,
} from './support/bound-workbench';
import {
  forgeErrors,
  listedIssue,
  pullRequestSummary,
  toolsRepository,
  toRepositoryReference,
} from './support/fake-forge';

const tools = toRepositoryReference(toolsRepository);

test('closing an issue as completed or not planned and reopening it act on the bound repository, carry back the forge text, and the issue reads back changed', async () => {
  const f = await boundToFakeForge('direct-actions-issue', { issues: [listedIssue(3), listedIssue(4)] });
  const read = async (number: number) => {
    const result = await issueDetail(f.workbench, f.projectId, number);
    assert.ok(result.ok);
    return [result.value.state, result.value.closedAs];
  };
  const actions: DirectAction[] = [
    { kind: 'closeIssue', number: 3, reason: 'completed' },
    { kind: 'closeIssue', number: 4, reason: 'notPlanned' },
    { kind: 'reopenIssue', number: 3 },
  ];
  try {
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[0]), {
      ok: true,
      value: 'closeIssue octo/tools#3',
    });
    assert.deepEqual(await read(3), ['closed', 'completed']);
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[1]), {
      ok: true,
      value: 'closeIssue octo/tools#4',
    });
    assert.deepEqual(await read(4), ['closed', 'notPlanned']);
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[2]), {
      ok: true,
      value: 'reopenIssue octo/tools#3',
    });
    assert.deepEqual(await read(3), ['open', null]);
    assert.deepEqual(
      f.forge.directActions,
      actions.map(action => ({ repository: tools, action })),
    );
  } finally {
    await f.close();
  }
});

test('a direct action reported on an issue reloads its detail, and its row shows the new state where it was', async () => {
  const f = await boundToFakeForge('direct-actions-reload', { issues: [listedIssue(3), listedIssue(4)] });
  const item = { kind: 'issue', number: 3 } as const;
  try {
    const listed = await showList(f.workbench, f.projectId);
    assert.deepEqual(
      listed.issues.loaded?.items.map(row => row.number),
      [4, 3],
    );
    await issueDetail(f.workbench, f.projectId, 3);
    assert.ok(
      (await f.workbench.performDirectAction(f.projectId, { kind: 'closeIssue', number: 3, reason: 'completed' })).ok,
    );
    let lists: ForgeLists | undefined;
    const detail = await shownDetail(f.workbench, f.projectId, {
      item,
      declare: async () => {
        lists = await shownLists(f.workbench, f.projectId, () =>
          f.workbench.repositories.sidebar.refetchChangedItem(f.projectId, item),
        );
      },
    });
    assert.deepEqual(
      lists?.issues.loaded?.items.map(row => [row.number, row.state]),
      [
        [4, 'open'],
        [3, 'closed'],
      ],
      'the closed issue stays in place among the open issues, showing its new state',
    );
    assert.ok(detail.ok && isIssueDetail(detail.value));
    assert.deepEqual([detail.value.state, detail.value.closedAs], ['closed', 'completed']);
  } finally {
    await f.close();
  }
});

test('merging with a method, closing and reopening a pull request act on the bound repository, carry back the forge text, and the pull request reads back changed', async () => {
  const f = await boundToFakeForge('direct-actions-pull-request', {
    pullRequests: [pullRequestSummary(12), pullRequestSummary(13)],
  });
  const read = async (number: number) => {
    const result = await pullRequestDetail(f.workbench, f.projectId, number);
    assert.ok(result.ok);
    return result.value.state;
  };
  const actions: DirectAction[] = [
    { kind: 'closePullRequest', number: 13 },
    { kind: 'reopenPullRequest', number: 13 },
    { kind: 'merge', number: 12, method: 'squash' },
  ];
  try {
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[0]), {
      ok: true,
      value: 'closePullRequest octo/tools#13',
    });
    assert.equal(await read(13), 'closed');
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[1]), {
      ok: true,
      value: 'reopenPullRequest octo/tools#13',
    });
    assert.equal(await read(13), 'open');
    assert.deepEqual(await f.workbench.performDirectAction(f.projectId, actions[2]), {
      ok: true,
      value: 'merge octo/tools#12',
    });
    assert.equal(await read(12), 'merged');
    assert.deepEqual(
      f.forge.directActions,
      actions.map(action => ({ repository: tools, action })),
    );
  } finally {
    await f.close();
  }
});

for (const error of forgeErrors)
  test(`a direct action the forge fails as ${error.kind} comes back as that failure, unchanged`, async () => {
    const f = await boundToFakeForge(`direct-actions-${error.kind}`, { issues: [listedIssue(3)] });
    try {
      f.forge.fail(error, 'runDirectAction');
      assert.deepEqual(await f.workbench.performDirectAction(f.projectId, { kind: 'reopenIssue', number: 3 }), {
        ok: false,
        error,
      });
    } finally {
      await f.close();
    }
  });
