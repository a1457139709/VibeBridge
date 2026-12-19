import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { stubSidebarApis } from './support/forge-lists';
import { listed, record, row } from './support/dispatch';
import { t } from './support/localization';

afterEach(cleanup);
before(stubSidebarApis);

test('locating a panel from the sidebar on the settings page goes back to the workspace', async () => {
  const dispatched = record(9, { projectId: 'alpha', panelId: 'alpha-panel' });
  const f = await listed(undefined, snapshot => {
    snapshot.projects[0].dispatches = [dispatched];
  });
  await f.user.click(screen.getByRole('button', { name: t('settings') }));
  await screen.findByRole('button', { name: t('back') });
  await f.user.click(within(row(9)).getByRole('button', { name: dispatched.skill }));
  await waitFor(() => assert.equal(screen.queryByRole('button', { name: t('back') }), null));
});
