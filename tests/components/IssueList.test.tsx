import './support/dom';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { testForge, testForgeRepository } from './support/forge';
import type { ForgeResult, RepositoryChoices } from '../../app/shared/forge/forge';
import {
  bug,
  failed,
  issue,
  openNoFilter,
  page,
  refresh,
  renderWorkbench,
  rows,
  stateFilter,
  stubSidebarApis,
} from './support/forge-lists';
import { requireValue } from '../../app/renderer/common/required';
import { descriptionParts, requireInstance, selectElement } from './support/elements';
import {
  alertMessages,
  currentlyBoundPath,
  forgeSidebar,
  repositoryOption,
  repositoryTitle,
  staleRetry,
  statusMessages,
} from './support/sidebar-queries';

afterEach(cleanup);
before(stubSidebarApis);

test('the issue list shows one page of rows with their state, number, age and labels, and Load more appends the next page', async () => {
  const { user, request } = renderWorkbench();
  const first = await request(1);
  assert.deepEqual(first, { ...first, projectId: 'alpha', query: { filter: openNoFilter, cursor: null } });
  first.answer(page([issue(9, { labels: [bug] }), issue(8)], 'next'));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 9', 'Issue 8']));
  const row = within(forgeSidebar()).getAllByRole('listitem')[0];
  assert.equal(selectElement('.forge-row-number', row).textContent, '#9');
  assert.equal(selectElement('time', row).textContent, t('hoursAgo', { count: 3 }));
  assert.ok(within(row).getByRole('button', { name: bug.name }));
  assert.ok(within(row).getByRole('img', { name: t('issueOpen') }), 'the state icon names the state');
  assert.ok(row.querySelector('.forge-row-action'), 'the row keeps room for dispatch');
  assert.ok(stateFilter('open', 7));
  assert.ok(stateFilter('closed', 2));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('loadMore') }));
  const more = await request(2);
  assert.deepEqual(more.query, { filter: openNoFilter, cursor: 'next' });
  more.answer(page([issue(7, { state: 'closed', closedAs: 'notPlanned' })]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 9', 'Issue 8', 'Issue 7']));
  assert.ok(within(forgeSidebar()).getByRole('img', { name: t('issueNotPlanned') }));
  assert.equal(
    within(forgeSidebar()).queryByRole('button', { name: t('loadMore') }),
    null,
    'the last page offers no more',
  );
});

test('Refresh is unavailable and shows progress while a request runs, and reloads the first page', async () => {
  const { user, request } = renderWorkbench();
  const first = await request(1);
  assert.ok(refresh().hasAttribute('disabled'));
  assert.equal(refresh().getAttribute('aria-busy'), 'true');
  first.answer(page([issue(1)], 'next'));
  await waitFor(() => assert.ok(!refresh().hasAttribute('disabled')));
  await user.click(refresh());
  const again = await request(2);
  assert.deepEqual(again.query, { filter: openNoFilter, cursor: null });
  assert.ok(refresh().hasAttribute('disabled'));
  again.answer(page([issue(2)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 2']));
});

test('a missing forge CLI fills the sidebar with install instructions, and Retry refreshes', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(failed({ kind: 'notInstalled' }));
  const link = await within(forgeSidebar()).findByRole('link', { name: t('installInstructions') });
  assert.equal(link.getAttribute('href'), testForge.installUrl);
  assert.ok(alertMessages().includes(t('forgeCliMissing', { cli: testForge.cli })));
  assert.equal(
    within(forgeSidebar()).queryByRole('tab', { name: t('issuesTab') }),
    null,
    'the state takes the whole content area',
  );
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('retry') }));
  (await request(2)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
});

test('a logged-out forge CLI offers to copy the login command and Retry', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(failed({ kind: 'loggedOut', detail: 'HTTP 401: Bad credentials' }));
  await user.click(
    await within(forgeSidebar()).findByRole('button', {
      name: t('copyCommand', { command: testForge.loginCommand }),
    }),
  );
  assert.equal(await navigator.clipboard.readText(), testForge.loginCommand);
  assert.ok(alertMessages().includes(t('forgeCliLoggedOut', { cli: testForge.cli })));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('retry') }));
  await request(2);
});

test('an inaccessible repository names the account and offers Retry and Change binding, which opens the change-binding page', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(
    failed({ kind: 'inaccessible', detail: 'GraphQL: Could not resolve to a Repository', account: 'ada' }),
  );
  await waitFor(() =>
    assert.ok(
      alertMessages().includes(
        t('repositoryInaccessible', { repository: 'ada/alpha', cli: testForge.cli, account: 'ada' }),
      ),
    ),
  );
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('retry') }));
  (await request(2)).answer(
    failed({ kind: 'inaccessible', detail: 'GraphQL: Could not resolve to a Repository', account: null }),
  );
  await waitFor(() =>
    assert.ok(
      alertMessages().includes(t('repositoryInaccessibleNoAccount', { repository: 'ada/alpha', cli: testForge.cli })),
    ),
  );
  await user.click(
    requireValue(
      within(forgeSidebar())
        .getAllByRole('button', { name: t('changeBinding') })
        .find(button => !button.closest('header')),
      'the Change binding button outside the header',
    ),
  );
  const search = await within(forgeSidebar()).findByRole('searchbox', { name: t('searchRepositories') });
  await waitFor(() =>
    assert.equal(document.activeElement, search, 'the change-binding page opens with focus in its search'),
  );
});

async function changeBindingPage(choices?: () => Promise<ForgeResult<RepositoryChoices>>) {
  const calls: unknown[] = [];
  const rendered = renderWorkbench(undefined, {
    fetchRepositoryChoices:
      choices ??
      (async () => ({
        ok: true,
        value: {
          account: 'ada',
          origin: testForgeRepository('ada/renamed'),
          repositories: ['ada/alpha', 'ada/renamed'].map(path => testForgeRepository(path)),
        },
      })),
    bindRepository: async (id, repository) => {
      calls.push(['bind', id, repository]);
      rendered.snapshot.projects[0].repository = repository;
      rendered.publish();
    },
    unbindRepository: async id => {
      calls.push(['unbind', id]);
      rendered.snapshot.projects[0].repository = null;
      rendered.publish();
    },
  });
  (await rendered.request(1)).answer(page([issue(1)]));
  await rendered.user.click(within(forgeSidebar()).getByRole('button', { name: t('changeBinding') }));
  await within(forgeSidebar()).findByRole('button', { name: t('bindingBack') });
  return { ...rendered, calls };
}

test('Change binding turns the sidebar to its change-binding page, and ← Back returns to the lists with focus in the sidebar', async () => {
  const { user, request } = await changeBindingPage();
  assert.equal(screen.queryByRole('dialog'), null, 'no dialog opens');
  assert.equal(currentlyBoundPath(), 'ada/alpha');
  const options = await within(forgeSidebar()).findAllByRole('option');
  assert.deepEqual(
    options.map(option => [option.dataset.path, descriptionParts(option)]),
    [
      ['ada/renamed', [t('repositoryOrigin')]],
      ['ada/alpha', [t('repositoryCurrent')]],
    ],
    'origin first, and the current binding marked',
  );
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('bindingBack') }));
  (await request(2)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  await waitFor(() => assert.ok(forgeSidebar().contains(document.activeElement), 'focus stays in the sidebar'));
});

test('picking another repository states what rebinding does, and Rebind to Y rebinds at once and returns to the lists', async () => {
  const { user, calls, request } = await changeBindingPage();
  assert.equal(
    requireInstance(within(forgeSidebar()).getByRole('button', { name: t('rebind') }), HTMLButtonElement).disabled,
    true,
  );
  await user.click(await waitFor(() => repositoryOption('ada/renamed')));
  const rebind = within(forgeSidebar()).getByRole('button', { name: t('rebindTo', { repository: 'ada/renamed' }) });
  assert.deepEqual(descriptionParts(rebind), [
    t('rebindConsequence', { repository: 'ada/renamed' }),
    t('rebindImpact'),
  ]);
  await user.click(rebind);
  assert.deepEqual(calls, [['bind', 'alpha', testForgeRepository('ada/renamed')]]);
  const next = await request(2);
  assert.equal(next.projectId, 'alpha');
  await waitFor(() => assert.equal(repositoryTitle(), 'ada/renamed'));
});

test('a bound repository the forge lists at a new path is listed once, there, as the current one, and Rebind stays unavailable', async () => {
  await changeBindingPage(async () => ({
    ok: true,
    value: {
      account: 'ada',
      origin: testForgeRepository('ada/renamed'),
      repositories: [
        testForgeRepository('ada/alpha-x', testForgeRepository('ada/alpha').id),
        testForgeRepository('ada/renamed'),
      ],
    },
  }));
  const options = await within(forgeSidebar()).findAllByRole('option');
  assert.deepEqual(
    options.map(option => [option.dataset.path, descriptionParts(option)]),
    [
      ['ada/renamed', [t('repositoryOrigin')]],
      ['ada/alpha-x', [t('repositoryCurrent')]],
    ],
  );
  assert.equal(
    requireInstance(within(forgeSidebar()).getByRole('button', { name: t('rebind') }), HTMLButtonElement).disabled,
    true,
  );
});

test('a binding changed elsewhere while the change-binding page shows returns the sidebar to the lists', async () => {
  const { snapshot, publish, request } = await changeBindingPage();
  snapshot.projects[0].repository = testForgeRepository('ada/renamed');
  publish();
  (await request(2)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  assert.equal(within(forgeSidebar()).queryByRole('button', { name: t('bindingBack') }), null);
});

test('Unbind states what unbinding does before its own Unbind carries it out, Cancel steps back, and it works without gh', async () => {
  const { user, calls } = await changeBindingPage(async () => ({
    ok: false,
    error: { kind: 'notInstalled' },
  }));
  await waitFor(() => assert.ok(alertMessages().includes(t('forgeNotInstalled', { cli: testForge.cli }))));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('unbind') }));
  assert.deepEqual(descriptionParts(within(forgeSidebar()).getByRole('button', { name: t('unbind') })), [
    t('unbindConsequence'),
    t('unbindImpact'),
  ]);
  const cancel = within(forgeSidebar()).getByRole('button', { name: t('cancel') });
  await waitFor(() => assert.equal(document.activeElement, cancel, 'focus moves to Cancel'));
  await user.click(cancel);
  assert.deepEqual(descriptionParts(within(forgeSidebar()).getByRole('button', { name: t('unbind') })), []);
  const unbind = within(forgeSidebar()).getByRole('button', { name: t('unbind') });
  await waitFor(() => assert.equal(document.activeElement, unbind, 'focus returns to Unbind'));
  assert.deepEqual(calls, []);
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('unbind') }));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('unbind') }));
  assert.deepEqual(calls, [['unbind', 'alpha']]);
  await waitFor(() => assert.equal(repositoryTitle(), t('noRepositoryBound')));
});

test('a transient failure keeps the rows under a stale notice, and fills the sidebar when there were none', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(failed({ kind: 'transient', detail: 'HTTP 502: Bad Gateway' }));
  await waitFor(() => assert.ok(alertMessages().includes(t('issuesLoadFailed', { reason: 'HTTP 502: Bad Gateway' }))));
  assert.equal(within(forgeSidebar()).queryByRole('tab', { name: t('issuesTab') }), null);
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('retry') }));
  (await request(2)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  await user.click(refresh());
  (await request(3)).answer(failed({ kind: 'transient', detail: 'API rate limit exceeded' }));
  await waitFor(() => assert.ok(statusMessages().includes(t('dataMayBeStale'))));
  assert.deepEqual(rows(), ['Issue 1'], 'the old rows stay');
  await user.click(staleRetry());
  (await request(4)).answer(page([issue(2)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 2']));
  assert.ok(!statusMessages().includes(t('dataMayBeStale')));
});

test('Load more pages the filter of the rows shown, even while a new search is still settling', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(page([issue(9)], 'next'));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 9']));
  await user.type(within(forgeSidebar()).getByRole('searchbox', { name: t('searchIssues') }), 'x');
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('loadMore') }));
  const more = await request(2);
  assert.deepEqual(more.query, { filter: openNoFilter, cursor: 'next' });
  more.answer(page([issue(8)]));
  const searched = await request(3);
  assert.deepEqual(searched.query, { filter: { search: 'x', state: 'open', labels: [] }, cursor: null });
  searched.answer(page([issue(5)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 5']));
});

test('a request that fails outside the forge fills the sidebar with its reason and Retry', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).fail(new Error('No repository bound'));
  await waitFor(() => assert.ok(alertMessages().includes(t('issuesLoadFailed', { reason: 'No repository bound' }))));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('retry') }));
  (await request(2)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
});

test('the current issue row is the one highlight: strong while the list has focus, faint once it does not, and its title has no focus ring', async () => {
  const style = document.createElement('style');
  style.textContent = ['app/renderer/style.css', 'app/renderer/forge/forge-sidebar.css']
    .map(file => readFileSync(file, 'utf8'))
    .join('\n');
  document.head.append(style);
  try {
    const { user, request } = renderWorkbench(undefined, { issueDetail: () => new Promise(() => {}) });
    (await request(1)).answer(page([issue(9), issue(8)]));
    await waitFor(() => assert.deepEqual(rows(), ['Issue 9', 'Issue 8']));
    const title = (name: string) => within(forgeSidebar()).getByRole('button', { name });
    const highlight = (name: string) =>
      window.getComputedStyle(requireInstance(title(name).closest('.forge-row'), HTMLElement)).boxShadow;
    const unhighlighted = highlight('Issue 8');
    title('Issue 9').focus();
    assert.equal(window.getComputedStyle(title('Issue 9')).outline, 'none', 'the title draws no focus ring of its own');
    const strong = highlight('Issue 9');
    assert.notEqual(strong, unhighlighted, 'the row focus is on is highlighted');
    await user.click(title('Issue 9'));
    await waitFor(() => assert.ok(!forgeSidebar().querySelector('.forge-rows')?.contains(document.activeElement)));
    const faint = highlight('Issue 9');
    assert.notEqual(faint, unhighlighted, "the open issue's row stays highlighted once focus leaves the list");
    assert.notEqual(faint, strong, 'and its highlight fades');
  } finally {
    style.remove();
  }
});
