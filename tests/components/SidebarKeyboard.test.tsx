import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { issue, page, renderWorkbench, stubSidebarApis, summary } from './support/forge-lists';
import { pullRequest } from '../support/pull-requests';
import { issueDetail, listed, record, row } from './support/dispatch';
import { selectElement, focusedElement } from './support/elements';
import { testForge } from './support/forge';
import { t } from './support/localization';
import { forgeSidebar, queryIssueDetail, queryPullRequestDetail } from './support/sidebar-queries';
import { requireValue } from '../../app/packages/kit/require-value';

afterEach(cleanup);
before(stubSidebarApis);

const parentWithTwoOpenSubIssues = () =>
  page([
    issue(20),
    issue(12, { parent: 10 }),
    issue(10, { subIssues: { closed: 0, total: 2, unlisted: 0, issues: [summary(12), summary(13)] } }),
    issue(5),
  ]);
const focusedRow = () => document.activeElement?.closest('.forge-row')?.querySelector('.forge-row-title')?.textContent;
const titleButton = (title: string) => within(forgeSidebar()).getByRole('button', { name: title });
const press = (key: string) => fireEvent.keyDown(focusedElement(), { key });

async function listedTree() {
  const f = renderWorkbench(undefined, { issueDetail: () => new Promise(() => {}) });
  (await f.request(1)).answer(parentWithTwoOpenSubIssues());
  await waitFor(() => assert.ok(titleButton('Issue 20')));
  return f;
}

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
