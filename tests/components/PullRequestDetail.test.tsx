import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { PullRequestReference } from '../../app/packages/forge/domain';
import { issue as listedIssue, stubSidebarApis } from './support/forge-lists';
import { selectElement } from './support/elements';
import {
  repositoryUrl,
  hoursAgo,
  links,
  detail,
  pane,
  listedIssueTitle,
  renderWorkbench,
  openPullRequest,
} from './support/pull-request-detail';
import { testForge, testForgeUrl } from './support/forge';
import { t } from './support/localization';
import {
  attachedImage,
  attachedImageUrl,
  attachedVideo,
  attachedVideoUrl,
  classesIn,
  highlightedTypeScriptBlock,
  highlightedTypeScriptClasses,
  expectedRenderedMath,
  expectedRichBlocks,
  forgeMath,
  forgeRichBlocks,
  renderedMathIn,
  richBlocksIn,
} from './support/forge-html';
import { nameIncluding } from './support/accessible-names';
import { forgeSidebar, detailHeading } from './support/sidebar-queries';

afterEach(cleanup);
before(stubSidebarApis);

test('a pull request row opens its detail: title, state, head into base, the changes on the forge, labels, and the issues it closes', async () => {
  const { user, request } = await openPullRequest(
    detail(12, {
      title: 'Read-only detail',
      head: 'feat/detail',
      labels: [{ name: 'bug', color: 'd73a4a' }],
      closingIssues: [
        { number: 3, title: 'Spec', state: 'open', closedAs: null, url: `${repositoryUrl}/issues/3` },
        {
          number: 8,
          title: 'Elsewhere',
          state: 'closed',
          closedAs: 'completed',
          url: `${testForgeUrl}/ada/other/issues/8`,
        },
      ],
    }),
  );
  const doc = within(pane());
  assert.equal(selectElement('.forge-pill', pane()).textContent, t('stateOpen'));
  const branches = selectElement('.forge-pull-branches', pane());
  assert.ok(branches.textContent?.includes(t('wantsToMerge', { author: 'lin', head: 'feat/detail', base: 'main' })));
  assert.equal(selectElement('time', branches).textContent, t('daysAgo', { count: 2 }));
  assert.equal(
    doc.getByRole('link', { name: t('viewChanges', { forge: testForge.name }) }).getAttribute('href'),
    `${repositoryUrl}/pull/12/files`,
  );
  assert.deepEqual(
    [...pane().querySelectorAll('.forge-label')].map(label => label.textContent),
    ['bug'],
  );
  const closes = doc.getByRole('group', { name: t('closesOnMerge') });
  const elsewhere = within(closes).getByRole('link');
  assert.deepEqual(
    [elsewhere.textContent?.includes('Elsewhere'), elsewhere.getAttribute('href')],
    [true, `${testForgeUrl}/ada/other/issues/8`],
    'an issue of another repository opens in the browser',
  );
  const spec = within(closes).getByRole('button', { name: name => name.includes('Spec') });
  await user.click(spec);
  const issue = await request(2);
  assert.deepEqual([issue.kind, issue.number], ['issue', 3], 'an issue of the bound repository opens in the sidebar');
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('detailBack') }));
  await detailHeading(pane(), 'Read-only detail', 12);
});

test('the body, comments and review summaries follow in time order, reviews with their verdict', async () => {
  await openPullRequest(
    detail(12, {
      title: 'Timeline',
      body: '<p>The body.</p>',
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: '<p>Handle the draft row.</p>', verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: '<p>Rebased.</p>', verdict: null },
        { author: 'alice', createdAt: hoursAgo(2), html: '<p>LGTM</p>', verdict: 'approved' },
      ],
    }),
  );
  const cards = within(pane())
    .getAllByRole('article')
    .map(card => [
      selectElement('header > b', card).textContent,
      card.querySelector('header .forge-checks')?.textContent ?? null,
      selectElement('time', card).textContent,
      selectElement('.forge-markdown', card).textContent,
    ]);
  assert.deepEqual(cards, [
    ['lin', null, t('daysAgo', { count: 2 }), 'The body.'],
    ['bob', t('verdictChangesRequested'), t('hoursAgo', { count: 4 }), 'Handle the draft row.'],
    ['kai', null, t('hoursAgo', { count: 3 }), 'Rebased.'],
    ['alice', t('verdictApproved'), t('hoursAgo', { count: 2 }), 'LGTM'],
  ]);
  assert.equal(pane().querySelector('.forge-earlier'), null, 'nothing came before the timeline');
  assert.deepEqual(
    within(selectElement('.forge-doc', pane())).getAllByRole('button'),
    within(selectElement('.forge-merge-actions', pane())).getAllByRole('button'),
    'the only buttons in the document are the merge actions, so there is no approve button',
  );
});

test('the body, comments and review summaries of a pull request pass the same HTML filter as an issue', async () => {
  const unsafe = '<script>steal()</script><p onclick="steal()">Kept.</p><iframe src="https://example.com"></iframe>';
  await openPullRequest(
    detail(12, {
      body: unsafe,
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: unsafe, verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: unsafe, verdict: null },
      ],
    }),
  );
  const posts = within(pane())
    .getAllByRole('article')
    .map(card => selectElement('.forge-markdown', card).innerHTML);
  assert.deepEqual(posts, ['<p>Kept.</p>', '<p>Kept.</p>', '<p>Kept.</p>']);
});

test('a highlighted code block in the body, comments and review summaries keeps its language and token classes and loses every other class', async () => {
  await openPullRequest(
    detail(12, {
      body: highlightedTypeScriptBlock,
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: highlightedTypeScriptBlock, verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: highlightedTypeScriptBlock, verdict: null },
      ],
    }),
  );
  assert.deepEqual(
    within(pane())
      .getAllByRole('article')
      .map(card => classesIn(selectElement('.forge-markdown', card))),
    [highlightedTypeScriptClasses, highlightedTypeScriptClasses, highlightedTypeScriptClasses],
  );
});

test('rich blocks in the body, comments and review summaries never show the forge loading placeholder, and map and model blocks link to the pull request on the forge', async () => {
  await openPullRequest(
    detail(12, {
      body: forgeRichBlocks,
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: forgeRichBlocks, verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: forgeRichBlocks, verdict: null },
      ],
    }),
  );
  const cards = await waitFor(() => {
    assert.equal(pane().querySelector('[aria-busy="true"]'), null);
    return within(pane()).getAllByRole('article');
  });
  const expected = expectedRichBlocks(`${repositoryUrl}/pull/12`, t('openOnForge', { forge: testForge.name }));
  assert.deepEqual(
    cards.map(card => richBlocksIn(selectElement('.forge-markdown', card))),
    [expected, expected, expected],
  );
});

test('inline and display maths in the body, comments and review summaries render as formulas, and an expression KaTeX rejects shows its TeX source as code', async () => {
  await openPullRequest(
    detail(12, {
      body: forgeMath,
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: forgeMath, verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: forgeMath, verdict: null },
      ],
    }),
  );
  const cards = await waitFor(() => {
    assert.equal(pane().querySelector('[aria-busy="true"]'), null);
    return within(pane()).getAllByRole('article');
  });
  assert.deepEqual(
    cards.map(card => renderedMathIn(selectElement('.forge-markdown', card))),
    [expectedRenderedMath, expectedRenderedMath, expectedRenderedMath],
  );
});

test('images and videos in the body, comments and review summaries show inline, and one that fails to load becomes a link to its original address', async () => {
  const media = `${attachedImage}${attachedVideo}<p><img src="http://example.com/plain.png" alt="Plain"></p>`;
  await openPullRequest(
    detail(12, {
      body: media,
      timeline: [
        { author: 'bob', createdAt: hoursAgo(4), html: media, verdict: 'changesRequested' },
        { author: 'kai', createdAt: hoursAgo(3), html: media, verdict: null },
      ],
    }),
  );
  const cards = within(pane()).getAllByRole('article');
  const shownMedia = (card: HTMLElement) =>
    [...card.querySelectorAll('.forge-markdown img, .forge-markdown video')].map(element => [
      element.localName,
      element.getAttribute('src'),
      element.getAttribute('referrerpolicy'),
      element.hasAttribute('controls'),
      element.getAttribute('preload'),
      element.hasAttribute('autoplay'),
      element.closest('a')?.getAttribute('href'),
    ]);
  const inline = [
    ['img', attachedImageUrl, 'no-referrer', false, null, false, attachedImageUrl],
    ['video', attachedVideoUrl, null, true, 'metadata', false, undefined],
  ];
  assert.deepEqual(cards.map(shownMedia), [inline, inline, inline]);
  assert.deepEqual(
    cards.map(card =>
      within(card)
        .getByRole('link', { name: t('openMedia', { name: 'Plain' }) })
        .getAttribute('href'),
    ),
    ['http://example.com/plain.png', 'http://example.com/plain.png', 'http://example.com/plain.png'],
    'an image without an https address stays a link',
  );
  for (const element of pane().querySelectorAll('.forge-markdown img, .forge-markdown video')) fireEvent.error(element);
  assert.deepEqual(
    cards.map(card => [
      shownMedia(card),
      within(card)
        .getByRole('link', { name: t('openMedia', { name: 'Screenshot' }) })
        .getAttribute('href'),
      within(card)
        .getByRole('link', { name: t('openMedia', { name: '7b3e8a1f-recording' }) })
        .getAttribute('href'),
    ]),
    [
      [[], attachedImageUrl, attachedVideoUrl],
      [[], attachedImageUrl, attachedVideoUrl],
      [[], attachedImageUrl, attachedVideoUrl],
    ],
  );
});

test('a timeline with earlier entries says how many at its top and links the pull request on the forge', async () => {
  await openPullRequest(
    detail(12, {
      body: '<p>The body.</p>',
      earlierEntryCount: 80,
      timeline: [{ author: 'kai', createdAt: hoursAgo(3), html: '<p>Rebased.</p>', verdict: null }],
    }),
  );
  const earlier = within(pane()).getByRole('link', {
    name: t('earlierEntries', { count: 80, forge: testForge.name }),
  });
  assert.equal(earlier.getAttribute('href'), `${repositoryUrl}/pull/12`);
  const [body, comment] = within(pane()).getAllByRole('article');
  assert.ok(
    body.compareDocumentPosition(earlier) & Node.DOCUMENT_POSITION_FOLLOWING &&
      earlier.compareDocumentPosition(comment) & Node.DOCUMENT_POSITION_FOLLOWING,
    'the notice sits between the body and the timeline',
  );
});

test('a pull request that closes an issue opens in the sidebar from the issue detail; one of another repository opens in the browser', async () => {
  const pull = (number: number, url: string): PullRequestReference => ({
    number,
    title: `Change ${number}`,
    state: 'open',
    checks: 'passed',
    url,
  });
  const { user, request } = renderWorkbench({
    closingPullRequests: [pull(12, `${repositoryUrl}/pull/12`), pull(40, `${testForgeUrl}/ada/other/pull/40`)],
  });
  await user.click(
    await within(await screen.findByRole('complementary', { name: testForge.name })).findByRole('button', {
      name: listedIssueTitle,
    }),
  );
  const issue = await request(1);
  issue.answer({
    ok: true,
    value: {
      ...listedIssue(3, { title: listedIssueTitle }),
      url: `${repositoryUrl}/issues/3`,
      author: 'lin',
      assignees: [],
      body: '',
      comments: [],
      commentCount: 0,
      parent: null,
      subIssues: [],
      subIssueProgress: { closed: 0, total: 0 },
      prerequisites: [],
      prerequisiteCount: 0,
      followUps: [],
      followUpCount: 0,
      closingPullRequests: [],
      links,
      canWrite: true,
    },
  });
  const closing = await within(forgeSidebar()).findByRole('group', { name: t('pullRequestAbbreviation') });
  assert.equal(
    within(closing)
      .getByRole('link', { name: nameIncluding('Change 40') })
      .getAttribute('href'),
    `${testForgeUrl}/ada/other/pull/40`,
  );
  const same = within(closing).getByRole('button', { name: nameIncluding('Change 12') });
  await user.click(same);
  const opened = await request(2);
  assert.deepEqual([opened.kind, opened.number], ['pullRequest', 12]);
  opened.answer({ ok: true, value: detail(12, { title: 'Change 12' }) });
  await detailHeading(pane(), 'Change 12', 12);
  assert.ok(pane().contains(document.activeElement), 'focus moves to the detail of the opened item');
});

test('a link to a pull request of the bound repository in the body opens it in the sidebar', async () => {
  const link = { href: `${repositoryUrl}/pull/11`, text: '#11' };
  const { user, request } = await openPullRequest(
    detail(12, { title: 'Linking', body: `<p>Follows <a href="${link.href}">${link.text}</a>.</p>` }),
  );
  await user.click(within(pane()).getByRole('link', { name: link.text }));
  const next = await request(2);
  assert.deepEqual([next.kind, next.number], ['pullRequest', 11]);
});
