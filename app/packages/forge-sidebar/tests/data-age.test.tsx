import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { failed, issue, page, refresh, renderWorkbench, rows, stubSidebarApis } from './support/forge-lists';
import { forgeSidebar } from './support/sidebar-queries';

afterEach(cleanup);
before(stubSidebarApis);

const shownAge = () => {
  const time = within(forgeSidebar()).getByRole('banner').querySelector('time');
  return {
    fetched: time?.getAttribute('datetime') ?? null,
    failed: !!time?.closest('.failed'),
    updating: within(within(forgeSidebar()).getByRole('banner'))
      .queryAllByRole('status')
      .map(status => status.textContent),
  };
};
const noAge = { fetched: null, failed: false, updating: [] };
const updating = { fetched: null, failed: false, updating: [t('updatingData')] };

test('a list not loaded yet shows no age, even while its first load runs', async () => {
  const { request } = renderWorkbench();
  await request(1);
  assert.deepEqual(shownAge(), noAge);
});

test('a fetched list shows when it was fetched', async context => {
  const fetchedAt = '2026-12-02T08:00:00.000Z';
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse(fetchedAt) });
  const { request } = renderWorkbench();
  (await request(1)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(shownAge(), { fetched: fetchedAt, failed: false, updating: [] }));
});

test('a loaded list that is loading again shows it is updating, whether or not its last update failed', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  await user.click(refresh());
  await request(2);
  assert.deepEqual(shownAge(), updating);
  (await request(2)).answer(failed({ kind: 'transient', detail: 'HTTP 502' }));
  await waitFor(() => assert.equal(shownAge().updating.length, 0));
  await user.click(refresh());
  await request(3);
  assert.deepEqual(shownAge(), updating);
});

test('a fetched list whose last update failed shows its age as failed', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  const fetched = shownAge().fetched;
  await user.click(refresh());
  (await request(2)).answer(failed({ kind: 'transient', detail: 'HTTP 502' }));
  await waitFor(() => assert.deepEqual(shownAge(), { fetched, failed: true, updating: [] }));
});

test('a list loading for a changed filter shows it is updating', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  await user.type(within(forgeSidebar()).getByRole('searchbox', { name: t('searchIssues') }), 'x');
  await request(2);
  assert.deepEqual(shownAge(), updating);
});

test('a list of another filter, still cached because loading the shown filter failed, shows no age', async () => {
  const { user, request } = renderWorkbench();
  (await request(1)).answer(page([issue(1)]));
  await waitFor(() => assert.deepEqual(rows(), ['Issue 1']));
  await user.type(within(forgeSidebar()).getByRole('searchbox', { name: t('searchIssues') }), 'x');
  (await request(2)).answer(failed({ kind: 'transient', detail: 'HTTP 502' }));
  await waitFor(() => assert.deepEqual(shownAge(), noAge));
});
