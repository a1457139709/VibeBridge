import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { panelTypeDefinitions } from '../../app/shared/panel-types';
import type { Snapshot } from '../../app/shared/model';
import { stubSidebarApis } from './support/forge-lists';
import {
  commandNamed,
  dispatchButton,
  listed,
  menu,
  newPanelItemParts,
  newPanelName,
  panelsMenu,
} from './support/dispatch';
import { descriptionParts, shownTextParts } from './support/elements';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);
before(stubSidebarApis);

const implement = 'implement';
const anyImplement = commandNamed(implement);

const newCopilotPanelItem = () =>
  within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(newPanelName('copilot')) });
const fillRefusalDescription = [
  t('dispatchMethodUnsupported', {
    panelType: panelTypeDefinitions.copilot.name,
    method: t('methodFill'),
    target: t('dispatchToNewPanel'),
  }),
  t('unavailablePanelHint'),
];
const fillingImplement = (snapshot: Snapshot) => {
  snapshot.settings.workflows.matt.commands[implement] = { method: 'fill' };
};

test('under Fill a new panel of a type that does not declare Fill for a new panel stays in place, greyed out as unavailable, and Space or a click does not dispatch to it', async () => {
  const f = await listed(undefined, fillingImplement);
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  await f.user.hover(newCopilotPanelItem());
  assert.equal(menu().getAttribute('aria-activedescendant'), newCopilotPanelItem().id, 'the cursor stops on it');
  assert.deepEqual(shownTextParts(newCopilotPanelItem()), [newPanelName('copilot'), t('fillUnsupported')]);
  assert.equal(newCopilotPanelItem().getAttribute('aria-disabled'), 'true');
  assert.deepEqual(descriptionParts(newCopilotPanelItem()), fillRefusalDescription, 'the preview explains why');
  await f.user.click(newCopilotPanelItem());
  await f.user.keyboard(' ');
  assert.ok(menu(), 'the menu stays open');
  assert.deepEqual(f.dispatches, []);
  await f.user.keyboard('{Alt>}');
  assert.equal(menu().getAttribute('aria-activedescendant'), newCopilotPanelItem().id, 'holding ⌥ keeps the cursor');
  assert.deepEqual(shownTextParts(newCopilotPanelItem()), newPanelItemParts('copilot'));
  assert.equal(newCopilotPanelItem().getAttribute('aria-disabled'), null);
  assert.deepEqual(descriptionParts(newCopilotPanelItem()), []);
  await f.user.keyboard(' {/Alt}');
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => [request.dispatchPanel, request.invertMethod]),
      [[{ kind: 'new', panelType: 'copilot' }, true]],
    ),
  );
});

test('the cursor returns to a last target that is unavailable under Fill', async () => {
  const f = await listed(undefined, fillingImplement);
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  await f.user.keyboard('{Alt>}');
  await f.user.click(newCopilotPanelItem());
  await f.user.keyboard('{/Alt}');
  await waitFor(() => assert.equal(f.dispatches.length, 1));
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  assert.equal(menu().getAttribute('aria-activedescendant'), newCopilotPanelItem().id);
  assert.deepEqual(shownTextParts(newCopilotPanelItem()), [
    newPanelName('copilot'),
    t('fillUnsupported'),
    t('lastDispatchPanel'),
  ]);
  assert.deepEqual(descriptionParts(newCopilotPanelItem()), fillRefusalDescription);
});
