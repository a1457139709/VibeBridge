import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, within } from '@testing-library/react';
import { stubSidebarApis } from './support/forge-lists';
import { detail, mergeArea, openPullRequest } from './support/pull-request-detail';
import { t } from './support/localization';
import { MergeMethod } from '../../forge/contract';
import { testForgeCapabilitiesWith } from './support/forge';

afterEach(cleanup);
before(stubSidebarApis);

const methodName = {
  [MergeMethod.merge]: t('mergeMethodMerge'),
  [MergeMethod.squash]: t('mergeMethodSquash'),
  [MergeMethod.rebase]: t('mergeMethodRebase'),
};

async function openMerge(methods: MergeMethod[], defaultMethod: MergeMethod, mergeMethods: MergeMethod[]) {
  return openPullRequest(detail(12, { mergeOptions: { methods, defaultMethod, queue: false } }), {
    capabilities: testForgeCapabilitiesWith({ mergeMethods }),
  });
}

async function readMergeChoice(user: Awaited<ReturnType<typeof openMerge>>['user']) {
  const [main] = within(mergeArea()).getAllByRole('button');
  const chooser = within(mergeArea()).queryByRole('button', { name: t('chooseMergeMethod') });
  if (chooser) await user.click(chooser);
  const menu = within(mergeArea()).queryByRole('menu', { name: t('chooseMergeMethod') });
  return {
    main: main.textContent,
    mergeable: !main.hasAttribute('disabled'),
    offered: menu
      ? within(menu)
          .getAllByRole('menuitemradio')
          .map(item => item.textContent)
      : [],
    checked: menu ? within(menu).getByRole('menuitemradio', { checked: true }).textContent : null,
  };
}

test('the merge offers the methods both the pull request and the forge allow, starting from the chosen one', async () => {
  const { user } = await openMerge([MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase], MergeMethod.rebase, [
    MergeMethod.rebase,
    MergeMethod.squash,
  ]);
  assert.deepEqual(await readMergeChoice(user), {
    main: methodName.rebase,
    mergeable: true,
    offered: [methodName.squash, methodName.rebase],
    checked: methodName.rebase,
  });
});

test('a chosen method the forge does not declare falls back to the first method offered', async () => {
  const { user } = await openMerge([MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase], MergeMethod.merge, [
    MergeMethod.squash,
    MergeMethod.rebase,
  ]);
  assert.deepEqual(await readMergeChoice(user), {
    main: methodName.squash,
    mergeable: true,
    offered: [methodName.squash, methodName.rebase],
    checked: methodName.squash,
  });
});

test('with one method offered, the merge uses it without a chooser', async () => {
  const { user } = await openMerge([MergeMethod.merge, MergeMethod.rebase], MergeMethod.merge, [MergeMethod.rebase]);
  assert.deepEqual(await readMergeChoice(user), {
    main: methodName.rebase,
    mergeable: true,
    offered: [],
    checked: null,
  });
});

test('with no method offered, there is nothing to merge with and no chooser', async () => {
  const { user } = await openMerge([MergeMethod.merge], MergeMethod.merge, [MergeMethod.squash]);
  assert.deepEqual(await readMergeChoice(user), {
    main: t('mergeButton'),
    mergeable: false,
    offered: [],
    checked: null,
  });
});
