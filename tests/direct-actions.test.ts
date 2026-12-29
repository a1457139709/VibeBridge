import test from 'node:test';
import assert from 'node:assert/strict';
import type { ForgeLists } from '#packages/forge-sidebar/protocol';
import type { DirectAction } from '#packages/forge/domain';
import type { Workbench } from '../app/main/workbench';
import { boundToFakeForge, issueDetail, pullRequestDetail, showList } from './support/bound-workbench';
import { until } from './support/interactive-workbench';
import { forgeErrors, listedIssue, pullRequestSummary, binding } from './support/fake-forge';

interface RecordedSidebar {
  lists: ForgeLists;
  detail: { number: number; state: string } | null;
  issueStates(): [number: number, state: string][];
}
function recordSidebar(workbench: Workbench, listed: ForgeLists) {
  const shown: RecordedSidebar = {
    lists: listed,
    detail: null,
    issueStates: () => (shown.lists.issues.loadedList?.items ?? []).map(row => [row.number, row.state]),
  };
  workbench.subscribe(event => {
    if (event.kind === 'forgeLists') shown.lists = event.lists;
    if (event.kind === 'forgeDetail' && event.detail?.result.ok) shown.detail = event.detail.result.value;
  });
  return shown;
}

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
      actions.map(action => ({ repository: binding, action })),
    );
  } finally {
    await f.close();
  }
});

test('a direct action reloads the open detail it changed, and its row shows the new state where it was', async () => {
  const f = await boundToFakeForge('direct-actions-reload', { issues: [listedIssue(3), listedIssue(4)] });
  try {
    const shown = recordSidebar(f.workbench, await showList(f.workbench, f.projectId));
    await issueDetail(f.workbench, f.projectId, 3);
    await f.workbench.performDirectAction(f.projectId, { kind: 'closeIssue', number: 3, reason: 'completed' });
    await until(() => shown.detail?.state === 'closed' && shown.issueStates()[1][1] === 'closed');
    assert.deepEqual(
      shown.issueStates(),
      [
        [4, 'open'],
        [3, 'closed'],
      ],
      'the closed issue stays in place among the open issues, showing its new state',
    );
    assert.deepEqual([shown.detail?.number, shown.detail?.state], [3, 'closed']);
  } finally {
    await f.close();
  }
});

test('a direct action that succeeds after its detail was closed still updates its row', async () => {
  const f = await boundToFakeForge('direct-actions-closed-detail', { issues: [listedIssue(3), listedIssue(4)] });
  try {
    const shown = recordSidebar(f.workbench, await showList(f.workbench, f.projectId));
    await issueDetail(f.workbench, f.projectId, 3);
    const answerAction = f.forge.holdNextAnswers(1);
    const performed = f.workbench.performDirectAction(f.projectId, {
      kind: 'closeIssue',
      number: 3,
      reason: 'completed',
    });
    await f.workbench.forgeSidebar.showDetail(f.projectId, null);
    answerAction();
    assert.ok((await performed).ok);
    await until(() => shown.issueStates()[1][1] === 'closed');
    assert.deepEqual(shown.issueStates(), [
      [4, 'open'],
      [3, 'closed'],
    ]);
  } finally {
    await f.close();
  }
});

test('a direct action answers before the forge is read again', async () => {
  const f = await boundToFakeForge('direct-actions-answer-first', { issues: [listedIssue(3)] });
  try {
    const shown = recordSidebar(f.workbench, await showList(f.workbench, f.projectId));
    const answerAction = f.forge.holdNextAnswers(1);
    const performed = f.workbench.performDirectAction(f.projectId, {
      kind: 'closeIssue',
      number: 3,
      reason: 'completed',
    });
    const answerReread = f.forge.holdNextAnswers(1);
    answerAction();
    assert.ok((await performed).ok);
    assert.deepEqual(shown.issueStates(), [[3, 'open']]);
    answerReread();
    await until(() => shown.issueStates()[0][1] === 'closed');
  } finally {
    await f.close();
  }
});

test('an unexpected error while reading the forge again is reported, and the direct action still succeeds', async () => {
  const f = await boundToFakeForge('direct-actions-reread-error', { issues: [listedIssue(3)] });
  try {
    await showList(f.workbench, f.projectId);
    f.forge.throwFrom(new Error('Unreadable answer'), 'fetchIssuesByNumber');
    assert.ok((await f.workbench.performDirectAction(f.projectId, { kind: 'reopenIssue', number: 3 })).ok);
    await until(() => f.workbench.buildSnapshot().errors.length > 0);
    assert.deepEqual(f.workbench.buildSnapshot().errors, ['Unreadable answer']);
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
      actions.map(action => ({ repository: binding, action })),
    );
  } finally {
    await f.close();
  }
});

for (const error of forgeErrors)
  test(`a direct action the forge fails as ${error.kind} comes back as that failure, unchanged`, async () => {
    const f = await boundToFakeForge(`direct-actions-${error.kind}`, { issues: [listedIssue(3)] });
    try {
      f.forge.fail(error, 'performDirectAction');
      assert.deepEqual(await f.workbench.performDirectAction(f.projectId, { kind: 'reopenIssue', number: 3 }), {
        ok: false,
        error,
      });
    } finally {
      await f.close();
    }
  });
