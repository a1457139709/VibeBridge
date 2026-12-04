import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { stubLayoutApis } from './support/no-layout';
import { testForgeCapabilities, testForge, testForgeUrl } from './support/forge';
import { selectElement } from './support/elements';
import { repositoryUrl, hoursAgo, summary, detail, renderWorkbench, pane, row } from './support/issue-detail';
import {
  alertIconByType,
  attachedImage,
  attachedImageUrl,
  attachedVideo,
  attachedVideoUrl,
  alertTypes,
  pageImageUrl,
  sourcedVideo,
  sourcedVideoUrl,
  unlinkedImageUrl,
  classesIn,
  expectedRenderedMath,
  expectedRichBlocks,
  forgeAlert,
  forgeMath,
  forgeRichBlocks,
  highlightedTypeScriptBlock,
  highlightedTypeScriptClasses,
  renderedMathIn,
  richBlocksIn,
} from './support/forge-html';
import { alertMessages, detailHeading, forgeSidebar, staleRetry, statusMessages } from './support/sidebar-queries';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  for (const target of [globalThis, window]) Object.assign(target, { KeyframeEffect: class {} });
  window.HTMLElement.prototype.checkVisibility = () => true;
});

test('clicking a row opens its detail beside the list, with the author, comment count and assignees, and closing it returns to the list alone', async () => {
  const { user, request } = renderWorkbench([summary(7, { title: 'Issue detail' }), summary(6)]);
  await user.click(await row('Issue detail'));
  const first = await request(1);
  assert.equal(first.number, 7);
  assert.deepEqual(statusMessages(pane()), [t('loadingDetail', { number: 7 })]);
  first.answer({
    ok: true,
    issue: detail(7, {
      title: 'Issue detail',
      state: 'closed',
      closedAs: 'completed',
      assignees: ['ada', 'kai'],
      commentCount: 2,
      body: '<p>The body.</p>',
      comments: [
        { author: 'kai', createdAt: hoursAgo(1), html: '<p>Resolution: overlay.</p>' },
        { author: null, createdAt: hoursAgo(1), html: '<p>Ghost.</p>' },
      ],
    }),
  });
  await detailHeading(pane(), 'Issue detail', 7);
  assert.equal(
    selectElement('.forge-pill', pane()).textContent,
    t('stateCompleted'),
    'the state pill names how it was closed',
  );
  const meta = selectElement('.forge-doc-meta', pane());
  assert.equal(selectElement('b', meta).textContent, 'lin');
  assert.equal(selectElement('time', meta).textContent, t('hoursAgo', { count: 3 }));
  for (const part of [t('issueOpened'), t('commentCount', { count: 2 }), t('assigneeList', { names: 'ada, kai' })])
    assert.ok(meta.textContent?.includes(part), part);
  assert.deepEqual(
    within(pane())
      .getAllByRole('article')
      .map(card => [card.querySelector('header > b')?.textContent, card.querySelector('.forge-markdown')?.textContent]),
    [
      ['lin', 'The body.'],
      ['kai', 'Resolution: overlay.'],
      [t('deletedAccount'), 'Ghost.'],
    ],
    'a comment from a deleted account names no one',
  );
  assert.equal(
    within(pane())
      .getByRole('link', { name: t('openOnForge', { forge: testForge.name }) })
      .getAttribute('href'),
    `${repositoryUrl}/issues/7`,
  );
  assert.equal(within(forgeSidebar()).getAllByRole('listitem').length, 2, 'the list stays visible');
  await user.click(within(pane()).getByRole('button', { name: t('closeDetail') }));
  assert.equal(within(forgeSidebar()).queryByRole('region', { name: t('issueDetail') }), null);
});

test('the body and comments pass the HTML filter, same-repository issue links open in the sidebar, and others go to the browser', async () => {
  const linkText = {
      sameRepository: '#3',
      externalDocument: 'the doc',
      script: 'this',
      otherRepository: 'other/repo#3',
    },
    emoji = '🎉';
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: `<p onclick="steal()">See <a class="issue-link" href="${testForgeUrl}/Ada/Alpha/issues/3">${linkText.sameRepository}</a>, <a href="https://example.com/doc">${linkText.externalDocument}</a>
      and <a href="javascript:steal()">${linkText.script}</a>.</p><script>steal()</script><style>p { display: none }</style>
      <img src="http://example.com/shot.png" alt="Screenshot">
      <a href="${testForgeUrl}/linked.png"><img src="http://example.com/linked.png" alt="Linked"></a>
      <iframe src="https://example.com"></iframe>
      <ul><li><input type="checkbox" checked> done</li></ul><g-emoji alias="tada">${emoji}</g-emoji><form><button>Submit</button></form>`,
      comments: [
        {
          author: 'kai',
          createdAt: hoursAgo(1),
          html: `<p>Merged in <a href="${testForgeUrl}/other/repo/issues/3">${linkText.otherRepository}</a>.</p><img src="x" onerror="steal()">`,
        },
      ],
    }),
  });
  const external = await within(pane()).findByRole('link', { name: linkText.externalDocument });
  const html = pane().innerHTML;
  for (const unsafe of [
    '<script',
    'steal()',
    '<style',
    '<iframe',
    '<img',
    'src="x"',
    '<form',
    '<button>Submit',
    'onclick',
    'onerror',
    'class="issue-link"',
  ]) {
    assert.ok(!html.includes(unsafe), `filtered out: ${unsafe}`);
  }
  assert.equal(external.parentElement?.tagName, 'P');
  assert.equal(
    [...pane().querySelectorAll('.forge-markdown a')]
      .find(link => link.textContent === linkText.script)
      ?.getAttribute('href'),
    null,
    'a script link loses its target',
  );
  assert.deepEqual([external.getAttribute('target'), external.getAttribute('rel')], ['_blank', 'noreferrer']);
  assert.equal(
    within(pane())
      .getByRole('link', { name: t('openMedia', { name: 'Screenshot' }) })
      .getAttribute('href'),
    'http://example.com/shot.png',
    'an image without an https address becomes a link to it',
  );
  assert.equal(
    within(pane())
      .getByRole('link', { name: t('openMedia', { name: 'Linked' }) })
      .getAttribute('href'),
    'http://example.com/linked.png',
  );
  assert.equal(pane().querySelector('a a'), null, 'an image the forge already links replaces that link');
  const checkbox = within(pane()).getByRole<HTMLInputElement>('checkbox');
  assert.ok(checkbox.checked && checkbox.disabled, 'a task list item stays read-only');
  assert.ok(pane().textContent?.includes(emoji));
  assert.equal(
    within(pane()).getByRole('link', { name: linkText.otherRepository }).getAttribute('target'),
    '_blank',
    'another repository opens in the browser',
  );

  await user.click(within(pane()).getByRole('link', { name: linkText.sameRepository }));
  const linked = await request(2);
  assert.equal(linked.number, 3, 'a same-repository issue link opens in the sidebar, whatever the case of its path');
  linked.answer({ ok: true, issue: detail(3, { title: 'Linked issue' }) });
  await detailHeading(pane(), 'Linked issue', 3);
  await user.click(within(pane()).getByRole('button', { name: t('detailBack') }));
  (await request(3)).answer({ ok: true, issue: detail(7) });
  await detailHeading(pane(), 'Issue 7', 7);
  assert.ok(
    within(pane()).getByRole<HTMLButtonElement>('button', { name: t('detailBack') }).disabled,
    'nothing before the first issue',
  );
});

test('the HTML filter keeps table cell alignment and spans, a numbered list start and open details, but no other attribute', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: `<table><tbody><tr><td align="right" colspan="2" rowspan="3" width="9">Cell</td></tr></tbody></table><ol start="4" reversed=""><li>Item</li></ol><details open=""><summary>More</summary></details>`,
    }),
  });
  await within(pane()).findByRole('cell');
  assert.equal(
    selectElement('.forge-markdown', pane()).innerHTML,
    '<table><tbody><tr><td align="right" colspan="2" rowspan="3">Cell</td></tr></tbody></table><ol start="4"><li>Item</li></ol><details open=""><summary>More</summary></details>',
  );
});

test('a highlighted code block in the body and comments keeps its language and token classes and loses every other class', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: highlightedTypeScriptBlock,
      comments: [{ author: 'kai', createdAt: hoursAgo(1), html: highlightedTypeScriptBlock }],
    }),
  });
  const posts = await waitFor(() => {
    const found = within(pane()).getAllByRole('article');
    assert.equal(found.length, 2);
    return found;
  });
  assert.deepEqual(
    posts.map(post => classesIn(selectElement('.forge-markdown', post))),
    [highlightedTypeScriptClasses, highlightedTypeScriptClasses],
  );
});

test('inline and display maths in the body and comments render as formulas, and an expression KaTeX rejects shows its TeX source as code', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, { body: forgeMath, comments: [{ author: 'kai', createdAt: hoursAgo(1), html: forgeMath }] }),
  });
  const posts = await waitFor(() => {
    const found = within(pane()).getAllByRole('article');
    assert.equal(found.length, 2);
    assert.equal(pane().querySelector('[aria-busy="true"]'), null);
    return found;
  });
  assert.deepEqual(
    posts.map(post => renderedMathIn(selectElement('.forge-markdown', post))),
    [expectedRenderedMath, expectedRenderedMath],
  );
});

test('rich blocks in the body and comments never show the forge loading placeholder: an invalid diagram shows its source, and map and model blocks show their source with a link to the issue on the forge', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: forgeRichBlocks,
      comments: [{ author: 'kai', createdAt: hoursAgo(1), html: forgeRichBlocks }],
    }),
  });
  const posts = await waitFor(() => {
    const found = within(pane()).getAllByRole('article');
    assert.equal(found.length, 2);
    assert.equal(pane().querySelector('[aria-busy="true"]'), null);
    return found;
  });
  const expected = expectedRichBlocks(`${repositoryUrl}/issues/7`, t('openOnForge', { forge: testForge.name }));
  assert.deepEqual(
    posts.map(post => richBlocksIn(selectElement('.forge-markdown', post))),
    [expected, expected],
  );
  assert.ok(
    fireEvent.click(within(posts[0]).getAllByRole('link', { name: t('openOnForge', { forge: testForge.name }) })[0]),
    'the link to the issue itself goes to the browser rather than reopening it in the sidebar',
  );
});

test('each alert in the body keeps its type and shows the app icon for that type instead of the forge svg', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({ ok: true, issue: detail(7, { body: alertTypes.map(forgeAlert).join('') }) });
  const markdown = await waitFor(() => selectElement('.forge-markdown', pane()));
  assert.deepEqual(
    [...markdown.children].map(alert => [
      alert.getAttribute('class'),
      selectElement('p', alert).getAttribute('class'),
      [...alert.querySelectorAll('svg')].map(icon => icon.getAttribute('class')),
    ]),
    alertTypes.map(type => [
      `markdown-alert markdown-alert-${type}`,
      'markdown-alert-title',
      [`octicon ${alertIconByType[type]} forge-alert-icon`],
    ]),
  );
});

test('an https image shows inline with its inline style and no referrer, and a click opens its original in the browser', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: `${attachedImage}<p><img src="${unlinkedImageUrl}" alt="Diagram"></p>`,
      comments: [{ author: 'kai', createdAt: hoursAgo(1), html: attachedImage }],
    }),
  });
  const images = await waitFor(() => {
    const found = within(pane()).getAllByRole('img', { name: name => ['Screenshot', 'Diagram'].includes(name) });
    assert.equal(found.length, 3);
    return found;
  });
  assert.deepEqual(
    images.map(image => [
      image.getAttribute('src'),
      image.getAttribute('referrerpolicy'),
      image.getAttribute('style'),
      image.closest('a')?.getAttribute('href'),
      image.closest('a')?.getAttribute('target'),
    ]),
    [
      [attachedImageUrl, 'no-referrer', 'max-width: 100%;', attachedImageUrl, '_blank'],
      [unlinkedImageUrl, 'no-referrer', null, unlinkedImageUrl, '_blank'],
      [attachedImageUrl, 'no-referrer', 'max-width: 100%;', attachedImageUrl, '_blank'],
    ],
  );
});

test('an https video shows inline with controls and its inline style, loading only its metadata and neither autoplaying nor looping', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: attachedVideo,
      comments: [
        { author: 'kai', createdAt: hoursAgo(1), html: `<video src="${attachedVideoUrl}" autoplay loop></video>` },
        { author: 'kai', createdAt: hoursAgo(1), html: sourcedVideo },
      ],
    }),
  });
  const videos = await waitFor(() => {
    const found = [...pane().querySelectorAll('.forge-markdown video')];
    assert.equal(found.length, 3);
    return found;
  });
  assert.deepEqual(
    videos.map(video => [
      video.getAttribute('src'),
      video.hasAttribute('controls'),
      video.getAttribute('preload'),
      video.hasAttribute('autoplay'),
      video.hasAttribute('loop'),
      video.getAttribute('style'),
    ]),
    [
      [attachedVideoUrl, true, 'metadata', false, false, 'max-height:640px; min-height: 200px'],
      [attachedVideoUrl, true, 'metadata', false, false, null],
      [sourcedVideoUrl, true, 'metadata', false, false, null],
    ],
  );
});

test('an image or video that fails to load becomes a link to its original address, replacing a link that held only it', async () => {
  const { user, request } = renderWorkbench([summary(7)]);
  await user.click(await row('Issue 7'));
  (await request(1)).answer({
    ok: true,
    issue: detail(7, {
      body: `${attachedImage}<p><a href="https://example.com/page"><img src="${pageImageUrl}" alt="Page"></a></p><p><img src="${unlinkedImageUrl}" alt="Unlinked"></p>`,
      comments: [{ author: 'kai', createdAt: hoursAgo(1), html: `${attachedVideo}${sourcedVideo}` }],
    }),
  });
  const media = await waitFor(() => {
    const found = [...pane().querySelectorAll('.forge-markdown img, .forge-markdown video')];
    assert.equal(found.length, 5);
    return found;
  });
  for (const element of media) fireEvent.error(element);
  assert.equal(pane().querySelector('.forge-markdown img, .forge-markdown video'), null);
  assert.equal(pane().querySelector('.forge-markdown a a'), null);
  assert.deepEqual(
    ['Screenshot', 'Page', 'Unlinked', '7b3e8a1f-recording', 'c5d2f7a0-walkthrough']
      .map(name => within(pane()).getByRole('link', { name: t('openMedia', { name }) }))
      .map(link => [link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]),
    [
      [attachedImageUrl, '_blank', 'noreferrer'],
      [pageImageUrl, '_blank', 'noreferrer'],
      [unlinkedImageUrl, '_blank', 'noreferrer'],
      [attachedVideoUrl, '_blank', 'noreferrer'],
      [sourcedVideoUrl, '_blank', 'noreferrer'],
    ],
  );
});

test('an overlaying detail leaves the layout area as it was, and a squeezing one narrows it until it closes', async () => {
  for (const detailCoexistence of ['overlay', 'squeeze'] as const) {
    const { user, request } = renderWorkbench([summary(7)], testForgeCapabilities, { detailCoexistence });
    const layoutArea = () => {
      const body = selectElement('.app-body');
      return [
        body.className,
        ...['--navigation-width', '--forge-sidebar-width'].map(name => body.style.getPropertyValue(name)),
      ];
    };
    const issue = await row('Issue 7');
    const before = layoutArea();
    await user.click(issue);
    (await request(1)).answer({ ok: true, issue: detail(7) });
    await detailHeading(pane(), 'Issue 7', 7);
    if (detailCoexistence === 'overlay')
      assert.deepEqual(layoutArea(), before, 'overlay changes nothing the layout area lays out by');
    else assert.ok(layoutArea()[0].includes('forge-detail-squeeze'), 'squeeze narrows the layout area');
    await user.click(within(pane()).getByRole('button', { name: t('closeDetail') }));
    await waitFor(() => assert.deepEqual(layoutArea(), before, 'closing the detail restores the layout area'));
    cleanup();
  }
});

test('leaving the lists closes a squeezing detail, and the lists come back without it', async () => {
  const { user, request } = renderWorkbench([summary(7)], testForgeCapabilities, { detailCoexistence: 'squeeze' });
  const squeezed = () => selectElement('.app-body').className.includes('forge-detail-squeeze');
  await user.click(await row('Issue 7'));
  (await request(1)).answer({ ok: true, issue: detail(7) });
  await detailHeading(pane(), 'Issue 7', 7);
  assert.ok(squeezed(), 'the open detail narrows the layout area');
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('changeBinding') }));
  await waitFor(() => assert.ok(!squeezed(), 'the change-binding page shows no detail'));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('bindingBack') }));
  await row('Issue 7');
  assert.equal(within(forgeSidebar()).queryByRole('region', { name: t('issueDetail') }), null);
  assert.ok(!squeezed(), 'the lists come back without the detail');
});

test('a detail that fails to load says why and Retry asks again', async () => {
  const { user, request } = renderWorkbench([summary(5)]);
  await user.click(await row('Issue 5'));
  (await request(1)).answer({
    ok: false,
    failure: { kind: 'transient', detail: 'HTTP 502: Bad Gateway', forge: testForge },
  });
  const loadFailure = () => alertMessages(pane());
  await waitFor(() =>
    assert.deepEqual(loadFailure(), [t('detailLoadFailed', { number: 5, reason: 'HTTP 502: Bad Gateway' })]),
  );
  await user.click(within(pane()).getByRole('button', { name: t('retry') }));
  const again = await request(2);
  assert.equal(again.number, 5);
  again.fail(new Error('Connection reset'));
  await waitFor(() =>
    assert.deepEqual(loadFailure(), [t('detailLoadFailed', { number: 5, reason: 'Connection reset' })]),
  );
});

test('a refresh of a shown detail that fails keeps it showing with a stale notice, and Retry asks again', async () => {
  const { user, request } = renderWorkbench([summary(5)]);
  await user.click(await row('Issue 5'));
  (await request(1)).answer({ ok: true, issue: detail(5) });
  await detailHeading(pane(), 'Issue 5', 5);
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('refresh') }));
  (await request(2)).answer({
    ok: false,
    failure: { kind: 'transient', detail: 'HTTP 502: Bad Gateway', forge: testForge },
  });
  await waitFor(() => assert.deepEqual(statusMessages(pane()), [t('dataMayBeStale')]));
  assert.ok(await detailHeading(pane(), 'Issue 5', 5), 'the shown detail stays');
  await user.click(staleRetry(pane()));
  (await request(3)).answer({ ok: true, issue: detail(5, { title: 'Renamed' }) });
  await detailHeading(pane(), 'Renamed', 5);
  assert.deepEqual(statusMessages(pane()), [], 'the new answer clears the notice');
});
