import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ForgeResult, RepositoryChoices, RepositoryReference } from '../../forge/contract';
import { toNestedMessage, encodeMessage } from '../../localization/messages';
import { stubLayoutApis } from './support/no-layout';
import { testForge, testForgeRepository } from './support/forge';
import { requireValue } from '../../kit/require-value';
import { requireInstance, selectElement } from './support/elements';
import { t } from './support/localization';
import { issue, page } from './support/forge-lists';
import {
  bindButton,
  boundProject,
  editProject,
  hideSidebar,
  openedSidebar,
  renderWorkbench,
  showSidebar,
  shownSidebar,
  toggle,
  unboundProject,
} from './support/forge-sidebar';
import {
  alertMessages,
  currentlyBoundPath,
  queryForgeSidebar,
  repositoryOption,
  repositoryTitle,
  statusMessages,
} from './support/sidebar-queries';

const sidebarHead = () => selectElement('header', openedSidebar());

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  for (const target of [globalThis, window]) Object.assign(target, { KeyframeEffect: class {} });
  window.HTMLElement.prototype.checkVisibility = () => true;
});

test('the button at the right end of the system bar opens the sidebar for the current project, with focus inside, and closes it', async () => {
  const { user, saved } = renderWorkbench();
  await screen.findByRole('button', { name: showSidebar });
  assert.equal(toggle().getAttribute('aria-label'), showSidebar, 'the toggle is the last item of the system bar');
  assert.equal(toggle().textContent, '', 'the toggle shows no count');
  assert.equal(queryForgeSidebar(), null);
  await user.click(toggle());
  const opened = openedSidebar();
  assert.equal(repositoryTitle(), 'ada/bound');
  assert.ok(opened.contains(document.activeElement), 'focus moves into the sidebar');
  assert.equal(toggle().getAttribute('aria-label'), hideSidebar);
  await user.click(toggle());
  assert.equal(queryForgeSidebar(), null);
  assert.deepEqual(saved, [
    { visible: true, width: 380 },
    { visible: false, width: 380 },
  ]);
});

test('the bound head shows when the list shown was fetched', async context => {
  const fetchedAt = '2026-12-02T08:00:00.000Z';
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse(fetchedAt) });
  renderWorkbench({ visible: true, width: 380 }, { issuePage: async () => page([issue(1)]) });
  await shownSidebar();
  await waitFor(() => assert.equal(selectElement('time', sidebarHead()).getAttribute('datetime'), fetchedAt));
});

test('the bound head shows the list is updating while a refresh loads it again', async () => {
  const pages = [async () => page([issue(1)]), () => new Promise<never>(() => {})];
  const { user } = renderWorkbench(
    { visible: true, width: 380 },
    { issuePage: () => requireValue(pages.shift(), 'an issue page')() },
  );
  await shownSidebar();
  await waitFor(() => selectElement('time', sidebarHead()));
  await user.click(within(sidebarHead()).getByRole('button', { name: t('refresh') }));
  await waitFor(() => assert.deepEqual(statusMessages(sidebarHead()), [t('updatingData')]));
});
