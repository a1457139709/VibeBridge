import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, within } from '@testing-library/react';
import { t } from './support/localization';
import { stubLayoutApis } from './support/no-layout';
import { testForge, testForgeCapabilitiesWith, testForgeUrl } from './support/forge';
import { descriptionParts } from './support/elements';
import { nameIncluding } from './support/accessible-names';
import type { ForgeCapabilities, IssueDetail, PullRequestReference } from '../../forge/contract';
import {
  detail,
  pane,
  reference,
  related,
  renderWorkbench,
  repositoryUrl,
  row,
  subIssue,
  summary,
} from './support/issue-detail';
import { detailHeading } from './support/sidebar-queries';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  for (const target of [globalThis, window]) Object.assign(target, { KeyframeEffect: class {} });
  window.HTMLElement.prototype.checkVisibility = () => true;
});

async function openIssue(issue: IssueDetail, capabilities: Partial<ForgeCapabilities> = {}) {
  const shown = renderWorkbench([summary(issue.number)], testForgeCapabilitiesWith(capabilities));
  await shown.user.click(await row(`Issue ${issue.number}`));
  (await shown.request(1)).answer({ ok: true, value: issue });
  await detailHeading(pane(), issue.title, issue.number);
  return shown;
}
type RelationRowName = 'prerequisites' | 'followUps' | 'pullRequestAbbreviation';
const relationRow = (id: RelationRowName) =>
  within(within(pane()).getByRole('region', { name: t('otherRelations') })).queryByRole('group', { name: t(id) });
const shownRow = (id: RelationRowName) => {
  const found = relationRow(id);
  assert.ok(found, `the ${id} row is shown`);
  return found;
};
const closed = { state: 'closed', closedAs: 'completed' } as const;
const elsewhere = (number: number, title: string) =>
  related(number, { title, url: `${testForgeUrl}/ada/other/issues/${number}`, path: 'ada/other' });

test('other relations list every prerequisite and every issue this one unlocks, closed ones included, and say how many prerequisites are unresolved', async () => {
  const { user, request } = await openIssue(
    detail(5, {
      title: 'Detail',
      prerequisites: [
        related(2, { title: 'Open blocker' }),
        related(3, { title: 'Closed blocker', ...closed }),
        elsewhere(4, 'Blocker elsewhere'),
      ],
      followUps: [related(8, { title: 'Waits on detail' }), related(9, { title: 'Done after detail', ...closed })],
    }),
  );
  const prerequisites = shownRow('prerequisites');
  assert.deepEqual(descriptionParts(prerequisites), [t('unresolvedPrerequisites', { count: 2 })]);
  assert.equal(
    within(prerequisites).getAllByRole('button').length,
    2,
    'prerequisites of this repository open in the sidebar',
  );
  assert.equal(
    within(prerequisites)
      .getByRole('link', { name: nameIncluding('Blocker elsewhere') })
      .getAttribute('href'),
    `${testForgeUrl}/ada/other/issues/4`,
    'a prerequisite of another repository opens in the browser',
  );
  assert.ok(within(prerequisites).getByRole('button', { name: nameIncluding('Closed blocker') }));
  const followUps = shownRow('followUps');
  assert.equal(within(followUps).getAllByRole('button').length, 2);
  assert.ok(within(followUps).getByRole('button', { name: nameIncluding('Done after detail') }));
  assert.equal(
    within(pane()).queryByRole('img', { name: t('blockedBy', { issues: '#2' }) }),
    null,
    'the head carries no blocked mark',
  );

  await user.click(within(prerequisites).getByRole('button', { name: nameIncluding('Open blocker') }));
  assert.equal((await request(2)).number, 2);
});

test('a relation of another repository names that repository, and opens in the browser', async () => {
  await openIssue(
    detail(5, { prerequisites: [elsewhere(4, 'Blocker elsewhere')], followUps: [elsewhere(7, 'Waits elsewhere')] }),
  );
  for (const [row, title] of [
    ['prerequisites', 'Blocker elsewhere'],
    ['followUps', 'Waits elsewhere'],
  ] as const) {
    const chip = within(shownRow(row)).getByRole('link', { name: nameIncluding(title) });
    assert.ok(chip.getAttribute('aria-label')?.includes('ada/other'), 'its accessible name holds the repository');
    assert.ok(chip.textContent?.startsWith('other#'), 'it shows the repository name before the number');
  }
});

test('prerequisites and unlocked issues past those the forge listed are counted from its totals, with a link to the issue on the forge', async () => {
  const listedPrerequisites = [related(2), related(3)];
  await openIssue(
    detail(5, {
      prerequisites: listedPrerequisites,
      prerequisiteTotal: 60,
      followUps: [related(8)],
      followUpTotal: 51,
    }),
  );
  for (const [row, count] of [
    ['prerequisites', 58],
    ['followUps', 50],
  ] as const) {
    assert.equal(
      within(shownRow(row))
        .getByRole('link', { name: t('moreRelations', { count, forge: testForge.name }) })
        .getAttribute('href'),
      `${repositoryUrl}/issues/5`,
    );
  }
});

test('prerequisites that are all closed read as all resolved', async () => {
  await openIssue(detail(5, { prerequisites: [related(3, closed)] }));
  assert.deepEqual(descriptionParts(shownRow('prerequisites')), [t('prerequisitesResolved')]);
});

test('an issue with no prerequisites and none it unlocks still shows the pull request row, saying there is none', async () => {
  await openIssue(detail(5));
  assert.equal(relationRow('prerequisites'), null);
  assert.equal(relationRow('followUps'), null);
  const pullRequests = shownRow('pullRequestAbbreviation');
  assert.deepEqual(descriptionParts(pullRequests), [t('noPullRequests')]);
  assert.equal(within(pullRequests).queryAllByRole('button').length, 0);
});

test("on a sub-issue's page, the relations already in the sibling list are left out, and a row left empty is not shown", async () => {
  const parent = {
    ...reference(1, { title: 'Spec' }),
    progress: { closed: 0, total: 3 },
    subIssues: [subIssue(4, { title: 'Model' }), subIssue(5, { title: 'View' }), subIssue(6, { title: 'Wiring' })],
  };
  await openIssue(
    detail(5, {
      title: 'View',
      parent,
      prerequisites: [related(4, { title: 'Model' }), elsewhere(4, 'Model elsewhere')],
      followUps: [related(6, { title: 'Wiring' })],
    }),
  );
  assert.equal(within(shownRow('prerequisites')).getAllByRole('link').length, 1);
  assert.ok(within(shownRow('prerequisites')).getByRole('link', { name: nameIncluding('Model elsewhere') }));
  assert.equal(within(shownRow('prerequisites')).queryAllByRole('button').length, 0);
  assert.equal(relationRow('followUps'), null);
});

test("on a sub-issue's page, relations past those the forge listed are counted even when the sibling list holds every listed one, and prerequisites left unlisted are not called resolved", async () => {
  const parent = {
    ...reference(1, { title: 'Spec' }),
    progress: { closed: 0, total: 3 },
    subIssues: [subIssue(4, { title: 'Model' }), subIssue(5, { title: 'View' }), subIssue(6, { title: 'Wiring' })],
  };
  await openIssue(
    detail(5, {
      title: 'View',
      parent,
      prerequisites: [related(4, { title: 'Model' })],
      prerequisiteTotal: 3,
      followUps: [related(6, { title: 'Wiring' }), related(7, { title: 'Release' })],
      followUpTotal: 52,
    }),
  );
  const prerequisites = shownRow('prerequisites');
  assert.deepEqual(
    within(prerequisites)
      .getAllByRole('link')
      .map(link => link.textContent),
    [t('moreRelations', { count: 2, forge: testForge.name })],
  );
  assert.deepEqual(descriptionParts(prerequisites), []);
  assert.deepEqual(
    within(shownRow('followUps'))
      .getAllByRole('button')
      .map(chip => chip.getAttribute('aria-label')),
    ['#7 Release'],
  );
  assert.ok(
    within(shownRow('followUps')).getByRole('link', { name: t('moreRelations', { count: 50, forge: testForge.name }) }),
  );
});

test('an issue that lists its own sub-issues keeps every relation, though it has a parent', async () => {
  const parent = {
    ...reference(1, { title: 'Spec' }),
    progress: { closed: 0, total: 2 },
    subIssues: [subIssue(4, { title: 'Model' }), subIssue(5, { title: 'View' })],
  };
  await openIssue(
    detail(5, {
      title: 'View',
      parent,
      subIssues: [subIssue(7)],
      subIssueProgress: { closed: 0, total: 1 },
      prerequisites: [related(4, { title: 'Model' })],
    }),
  );
  assert.equal(within(shownRow('prerequisites')).getAllByRole('button').length, 1);
});

test('a forge without blocking shows neither the prerequisites nor the unlocks row, but still the pull request row', async () => {
  await openIssue(detail(5, { prerequisites: [related(2)], followUps: [related(8)] }), { prerequisites: false });
  assert.equal(relationRow('prerequisites'), null);
  assert.equal(relationRow('followUps'), null);
  assert.ok(shownRow('pullRequestAbbreviation'));
});

test('the pull request row lists every pull request that closes the issue on merge, each with its state and checks conclusion', async () => {
  const pull = (reference: Omit<PullRequestReference, 'url'>): PullRequestReference => ({
    ...reference,
    url: `${repositoryUrl}/pull/${reference.number}`,
  });
  const closing = [
    pull({ number: 40, title: 'Passing', state: 'open', checks: 'passed' }),
    pull({ number: 41, title: 'Running', state: 'draft', checks: 'pending' }),
    pull({ number: 42, title: 'Failing', state: 'open', checks: 'failed' }),
    pull({ number: 43, title: 'Merged', state: 'merged', checks: 'passed' }),
    pull({ number: 44, title: 'Abandoned', state: 'closed', checks: 'failed' }),
    pull({ number: 45, title: 'Unchecked', state: 'open', checks: 'none' }),
  ];
  await openIssue(detail(5, { closingPullRequests: closing }));
  const pullRequests = shownRow('pullRequestAbbreviation');
  const chips = within(pullRequests).getAllByRole('button');
  assert.deepEqual(
    chips,
    closing.map(({ title }) => within(pullRequests).getByRole('button', { name: nameIncluding(title) })),
    'each, of the bound repository, opens in the sidebar, in order',
  );
  assert.deepEqual(
    chips.map(chip =>
      within(chip)
        .getAllByRole('img')
        .map(image => image.getAttribute('aria-label')),
    ),
    [
      [t('pullRequestOpen'), t('checksPassed')],
      [t('pullRequestDraft'), t('checksPending')],
      [t('pullRequestOpen'), t('checksFailed')],
      [t('pullRequestMerged')],
      [t('pullRequestClosed')],
      [t('pullRequestOpen')],
    ],
    'each names its state, and an open one its checks conclusion',
  );
  assert.deepEqual(descriptionParts(pullRequests), []);
});
