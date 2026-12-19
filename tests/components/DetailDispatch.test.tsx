import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { IssueDetail } from '../../app/packages/forge/contract';
import type { DispatchRecordView } from '../../app/packages/dispatch/contract';
import type { Snapshot } from '../../app/snapshot';
import { t } from './support/localization';
import { stubSidebarApis } from './support/forge-lists';
import {
  issueButton,
  issueDetail as detail,
  listed,
  menu,
  panelOf,
  record,
  panelsMenu,
  trayTitle,
  commandNamed,
} from './support/dispatch';
import { panelTypeDefinitions } from '../../app/packages/panel-types/contract';
import { requireValue } from '../../app/packages/kit/require-value';
import { selectElement } from './support/elements';
import { forgeSidebar, detailHeading } from './support/sidebar-queries';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);
before(stubSidebarApis);

async function opened(
  issue: IssueDetail,
  change: (snapshot: Snapshot) => void = () => {},
  dispatch?: Parameters<typeof listed>[0],
) {
  const f = await listed(dispatch, change);
  f.forge.issueDetail = async () => ({ ok: true, value: issue });
  await f.user.click(issueButton(issue.number));
  await detailHeading(pane(), issue.title, issue.number);
  return f;
}
const pane = () => within(forgeSidebar()).getByRole('region', { name: t('issueDetail') });
const records = (count: number) => within(pane()).getByRole('region', { name: t('dispatchRecords', { count }) });
const implement = 'implement',
  toSpec = 'to-spec',
  grillMe = 'grill-me',
  tdd = 'tdd';
const withoutSession = ({ sessionId: _, ...rest }: DispatchRecordView): DispatchRecordView => rest;
const aged = (hours: number, location: DispatchRecordView['location'], extra: Partial<DispatchRecordView> = {}) =>
  record(9, location, { dispatchedAt: new Date(Date.now() - hours * 3600e3).toISOString(), ...extra });

test("filling a panel from the detail's Dispatch locates the panel and closes the detail", async () => {
  const f = await opened(detail(9), undefined, async (_, request) => ({
    method: 'fill',
    panelId: panelOf(request),
  }));
  const activated: string[] = [];
  window.workbench.activateProject = async id => {
    activated.push(id);
  };
  await f.user.click(within(selectElement('.forge-doc-head', pane())).getByRole('button', { name: t('dispatch') }));
  await f.user.hover(within(menu()).getByRole('menuitem', commandNamed(implement, ['submit'])));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(trayTitle) }));
  await waitFor(() => assert.deepEqual(activated, ['alpha'], "the filled panel's project is shown"));
  assert.equal(within(forgeSidebar()).queryByRole('region', { name: t('issueDetail') }), null);
});

const line = (item: HTMLElement) =>
  [...item.querySelectorAll<HTMLElement>(':scope > *')].map(part =>
    part.getAttribute('role') === 'img' ? part.getAttribute('aria-label') : part.textContent,
  );

test("unfolded Dispatch records list all the issue's dispatches newest first, one line each: when, the Agent type, the skill and the session ID", async () => {
  const located = aged(2, { projectId: 'beta', panelId: 'beta-panel' }, { skill: grillMe, sessionId: 'ccccdddd-1111' });
  const f = await opened(detail(9), snapshot => {
    snapshot.projects[0].dispatches = [
      aged(50, null, { panelType: 'claude', skill: toSpec, sessionId: 'aaaabbbb-1111-2222-3333-444455556666' }),
      located,
      withoutSession(aged(1, { projectId: 'alpha', panelId: 'tray' }, { skill: tdd })),
      record(8, null),
    ];
  });
  await f.user.click(within(records(3)).getByRole('button', { name: t('dispatchRecords', { count: 3 }) }));
  await waitFor(() => assert.equal(within(records(3)).getAllByRole('listitem').length, 3));
  const shown = within(records(3)).getAllByRole('listitem');
  assert.deepEqual(shown.map(line), [
    [t('hoursAgo', { count: 1 }), panelTypeDefinitions.codex.name, tdd],
    [t('hoursAgo', { count: 2 }), panelTypeDefinitions.codex.name, grillMe, 'ccccdddd'],
    [t('daysAgo', { count: 2 }), panelTypeDefinitions.claude.name, toSpec, 'aaaabbbb'],
  ]);
  assert.deepEqual(
    shown.map((item, index) => !!within(item).queryByRole('button', { name: [tdd, grillMe, toSpec][index] })),
    [true, true, false],
    'the skill locates only when a panel is on its session',
  );
  assert.equal(
    requireValue(shown[2].querySelector('.dispatch-skill'), 'the skill of the oldest record').getAttribute('data-hint'),
    t('dispatchSkillGone', { skill: toSpec, age: t('daysAgo', { count: 2 }) }),
  );

  const activated: string[] = [];
  window.workbench.activateProject = async id => {
    activated.push(id);
    f.snapshot.activeProjectId = id;
    f.publish();
  };
  await f.user.click(within(shown[1]).getByRole('button', { name: located.skill }));
  await waitFor(() => assert.deepEqual(activated, ['beta']));
});
