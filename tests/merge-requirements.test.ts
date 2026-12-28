import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMergeMethod } from '../app/renderer/forge-sidebar/merge-requirements';
import type { MergeMethod } from '../app/packages/forge/domain';

const pullRequest = (methods: MergeMethod[], defaultMethod: MergeMethod = methods[0] ?? 'merge') => ({
  mergeOptions: { methods, defaultMethod, queueEnabled: false },
});

test('the merge offers the methods both the pull request and the forge allow, starting from the chosen one', () => {
  assert.deepEqual(
    chooseMergeMethod(pullRequest(['merge', 'squash', 'rebase']), { mergeMethods: ['rebase', 'squash'] }, 'rebase'),
    { methods: ['squash', 'rebase'], method: 'rebase', hasChoice: true },
  );
});

test('a chosen method the forge does not declare falls back to the first method offered', () => {
  assert.deepEqual(
    chooseMergeMethod(pullRequest(['merge', 'squash', 'rebase']), { mergeMethods: ['squash', 'rebase'] }, 'merge'),
    { methods: ['squash', 'rebase'], method: 'squash', hasChoice: true },
  );
});

test('with one method offered, the merge uses it without a chooser', () => {
  assert.deepEqual(chooseMergeMethod(pullRequest(['merge', 'rebase']), { mergeMethods: ['rebase'] }, 'merge'), {
    methods: ['rebase'],
    method: 'rebase',
    hasChoice: false,
  });
});

test('with no method offered, there is nothing to merge with and no chooser', () => {
  assert.deepEqual(chooseMergeMethod(pullRequest(['merge']), { mergeMethods: ['squash'] }, 'merge'), {
    methods: [],
    method: null,
    hasChoice: false,
  });
});
