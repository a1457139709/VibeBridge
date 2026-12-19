import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, within } from '@testing-library/react';
import { t } from './support/localization';
import { stubLayoutApis } from './support/no-layout';
import { testForge } from './support/forge';
import { detail, renderWorkbench, pane, row, summary } from './support/issue-detail';
import { detailHeading } from './support/sidebar-queries';

afterEach(cleanup);
before(stubLayoutApis);

const comments = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    author: 'kai',
    createdAt: '2026-01-01T00:00:00Z',
    html: `<p>comment ${index}</p>`,
  }));

async function openWithComments(count: number, commentCount: number) {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({ ok: true, value: detail(7, { comments: comments(count), commentCount }) });
  await detailHeading(pane(), 'Issue 7', 7);
  return user;
}

const timeline = () => {
  const region = within(pane()).getByRole('region', { name: t('issueComments') });
  return {
    shown: within(region)
      .getAllByRole('article')
      .map(comment => comment.querySelector('p')?.textContent),
    earlierButton: within(region).queryByRole('button')?.textContent ?? null,
    earlierLink: within(region).queryByRole('link')?.textContent ?? null,
  };
};

test('a folded timeline shows the latest two comments and counts the rest as hidden', async () => {
  await openWithComments(5, 5);
  assert.deepEqual(timeline(), {
    shown: ['comment 3', 'comment 4'],
    earlierButton: t('showEarlierComments', { count: 3 }),
    earlierLink: null,
  });
});

test('an expanded timeline shows every comment read and counts those left on the forge', async () => {
  const user = await openWithComments(4, 9);
  await user.click(within(pane()).getByRole('button', { name: t('showEarlierComments', { count: 2 }) }));
  assert.deepEqual(timeline(), {
    shown: ['comment 0', 'comment 1', 'comment 2', 'comment 3'],
    earlierButton: null,
    earlierLink: t('earlierEntries', { count: 5, forge: testForge.name }),
  });
});

test('with no more than two comments read nothing folds, so those left on the forge are counted at once', async () => {
  await openWithComments(2, 7);
  assert.deepEqual(timeline(), {
    shown: ['comment 0', 'comment 1'],
    earlierButton: null,
    earlierLink: t('earlierEntries', { count: 5, forge: testForge.name }),
  });
});

test('a folded timeline leaves the comments on the forge uncounted until it is expanded', async () => {
  await openWithComments(3, 7);
  assert.deepEqual(timeline(), {
    shown: ['comment 1', 'comment 2'],
    earlierButton: t('showEarlierComments', { count: 1 }),
    earlierLink: null,
  });
});
