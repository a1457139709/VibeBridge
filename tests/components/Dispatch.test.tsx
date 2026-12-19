import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { buildDefaultShortcuts, formatShortcut } from '../../app/packages/shortcuts/contract';
import { dispatchableTypes } from '../../app/packages/panel-types/contract';
import { requireValue } from '../../app/packages/kit/require-value';
import { stubSidebarApis, summary } from './support/forge-lists';
import {
  command,
  cursor,
  dispatchButton,
  hoursAgo,
  issueButton,
  listed,
  menu,
  newPanelItemParts,
  newPanelName,
  panelOf,
  panelItemParts,
  record,
  residentTitle,
  row,
  panelsMenu,
  trayTitle,
  commandNamed,
} from './support/dispatch';
import { descriptionParts, selectElement, shownTextParts } from './support/elements';
import { forgeSidebar, queryIssueDetail } from './support/sidebar-queries';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);
before(stubSidebarApis);

const implement = 'implement',
  toSpec = 'to-spec',
  grillMe = 'grill-me',
  fresh = 'Fresh',
  shellTitle = 'red@Mac: ~/alpha';
const preview = () => selectElement('.dispatch-preview', panelsMenu(implement));
const anyImplement = commandNamed(implement);
const submitImplement = commandNamed(implement, ['submit']);

test('filling a panel locates it, closes the detail, keeps the sidebar open and reloads the dispatched issue', async () => {
  const f = await listed(async (_, request) => ({ method: 'fill', panelId: panelOf(request) }));
  const activated: string[] = [];
  window.workbench.activateProject = async id => {
    activated.push(id);
  };
  const detailsAsked: number[] = [];
  f.forge.issueDetail = (_, number) => {
    detailsAsked.push(number);
    return new Promise(() => {});
  };
  const rowsAsked: number[][] = [];
  f.forge.issuesByNumber = (_, numbers) => {
    rowsAsked.push(numbers);
    return new Promise(() => {});
  };
  await f.user.click(issueButton(9));
  await waitFor(() => assert.ok(queryIssueDetail()));
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', submitImplement));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(residentTitle) }));
  await waitFor(() => assert.equal(queryIssueDetail(), null));
  assert.ok(forgeSidebar());
  await waitFor(() => assert.deepEqual(rowsAsked, [[9]], 'its row reloaded by number once dispatched'));
  assert.deepEqual(detailsAsked, [9], 'the detail read once, when opened');
  await waitFor(() => assert.deepEqual(activated, ['alpha'], "the filled panel's project is shown"));
});

test('filling a new panel expands it once it joins the tray, closes the detail and keeps the sidebar open', async () => {
  const f = await listed(async () => ({ method: 'fill', panelId: 'new-panel' }));
  await f.user.click(issueButton(9));
  await waitFor(() => assert.ok(queryIssueDetail()));
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', submitImplement));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(newPanelName('pi')) }));
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => request.dispatchPanel),
      [{ kind: 'new', panelType: 'pi' }],
    ),
  );
  f.snapshot.projects[0].ephemeralPanels.push({
    id: 'new-panel',
    type: 'pi',
    run: { id: 'new-run', panelId: 'new-panel', projectId: 'alpha', state: 'running', title: fresh },
  });
  f.publish();
  const card = await waitFor(() =>
    within(screen.getByRole('region', { name: t('panelTray') })).getByRole('button', { name: nameIncluding(fresh) }),
  );
  await waitFor(() => assert.equal(card.getAttribute('aria-pressed'), 'true'));
  await waitFor(() => assert.equal(queryIssueDetail(), null));
  assert.ok(forgeSidebar());
});

const skillOf = (number: number) => row(number).querySelector('.dispatch-skill');

test("an issue row shows only its latest dispatch's skill: a link to its panel with its age in the hint", async () => {
  const latest = record(9, { projectId: 'beta', panelId: 'beta-panel' }, { skill: grillMe, dispatchedAt: hoursAgo(2) });
  const f = await listed(undefined, snapshot => {
    snapshot.projects[0].dispatches = [
      record(9, null, { skill: toSpec }),
      latest,
      record(8, { projectId: 'beta', panelId: 'beta-panel' }),
    ];
  });
  const skill = within(row(9)).getByRole('button', { name: latest.skill });
  assert.equal(
    skill.getAttribute('data-hint'),
    t('dispatchSkillLocatable', {
      skill: grillMe,
      age: t('hoursAgo', { count: 2 }),
      shortcut: formatShortcut(buildDefaultShortcuts().locateDispatchedPanel),
    }),
  );
  assert.equal(row(9).querySelectorAll('.dispatch-skill').length, 1, 'earlier dispatches do not show');
  assert.equal(skillOf(8), null, 'a closed issue shows no dispatch');
  const activated: string[] = [];
  window.workbench.activateProject = async id => {
    activated.push(id);
    f.snapshot.activeProjectId = id;
    f.publish();
  };
  await f.user.click(skill);
  await waitFor(() => assert.deepEqual(activated, ['beta']));
});
