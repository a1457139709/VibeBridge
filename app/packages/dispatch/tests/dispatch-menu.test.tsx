import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { cleanup, fireEvent } from '@testing-library/react';
import {
  dispatchableTypes,
  dispatchMethodLabels,
  panelTypeDefinitions,
  DispatchMethod,
  DispatchableType,
} from '../../panel-types/contract';
import { encodeMessage, toNestedMessage } from '../../localization/messages';
import { buildDefaultSettingsByWorkflow, workflowsById } from '../contract';
import { renderDispatchMenu, shownTextParts, t, translate } from './support/dispatch-menu';

afterEach(cleanup);

const newPanelParts = (panelType: DispatchableType, note = t('ephemeralPanel')) => [
  t('dispatchNew', { panelType: panelTypeDefinitions[panelType].name }),
  note,
];
const commandParts = (skill: string, method: DispatchMethod) => [skill, t(dispatchMethodLabels[method])];
const fillingImplement = () => {
  const settingsByWorkflow = buildDefaultSettingsByWorkflow();
  settingsByWorkflow.matt.commands.implement = { method: DispatchMethod.fill };
  return settingsByWorkflow;
};
const lastDispatchedToEphemeralCodex = new Map([
  ['matt/implement', { kind: 'existing', panelId: 'ephemeral-codex' } as const],
]);
const ephemeralCodexIndex = dispatchableTypes.length + 1;

test('an expanded command lists a new panel of each dispatchable type, then the live dispatchable panels, resident first', async () => {
  const menu = renderDispatchMenu();
  await menu.expand();
  assert.deepEqual(menu.panelItems().map(shownTextParts), [
    ...dispatchableTypes.map(panelType => newPanelParts(panelType)),
    [panelTypeDefinitions.claude.name, 'resident-claude session', t('residentPanel')],
    [panelTypeDefinitions.codex.name, 'ephemeral-codex session', t('ephemeralPanel')],
  ]);
});

test('with no command expanded the menu lists no dispatch panels', () => {
  const menu = renderDispatchMenu();
  assert.equal(menu.panelsMenu(), null);
});

test("each command of an enabled workflow shows the dispatch method configured for it, in the workflow's order", () => {
  const menu = renderDispatchMenu({ settingsByWorkflow: fillingImplement() });
  const commands = menu.commandItems().map(shownTextParts);
  assert.deepEqual(
    commands.map(([skill]) => skill),
    workflowsById.matt.commands.map(command => command.skill),
  );
  assert.deepEqual(
    commands.filter(([skill]) => ['to-spec', 'implement'].includes(skill)),
    [commandParts('to-spec', DispatchMethod.submit), commandParts('implement', DispatchMethod.fill)],
  );
});

test('while the method is inverted each command shows the other dispatch method', async () => {
  const menu = renderDispatchMenu({ settingsByWorkflow: fillingImplement() });
  await menu.user.keyboard('{Alt>}');
  assert.deepEqual(
    menu
      .commandItems()
      .map(shownTextParts)
      .filter(([skill]) => ['to-spec', 'implement'].includes(skill)),
    [commandParts('to-spec', DispatchMethod.fill), commandParts('implement', DispatchMethod.submit)],
  );
});

test('with no workflow enabled the menu lists no commands and no dispatch panels', () => {
  const settingsByWorkflow = buildDefaultSettingsByWorkflow();
  settingsByWorkflow.matt.enabled = false;
  const menu = renderDispatchMenu({ settingsByWorkflow });
  assert.deepEqual([menu.commandItems(), menu.panelItems()], [[], []]);
});

const fillUnsupportedOnNewPanel = (panelType: DispatchableType) =>
  newPanelParts(
    panelType,
    translate({
      id: 'dispatchMethodUnsupported',
      values: {
        panelType: panelTypeDefinitions[panelType].name,
        method: toNestedMessage(encodeMessage('methodFill')),
        target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
      },
    }),
  );

test('under Fill a new panel of a type that does not declare Fill for a new panel is unavailable, naming the type, the method and the panel kind', async () => {
  const menu = renderDispatchMenu({ settingsByWorkflow: fillingImplement() });
  await menu.expand();
  assert.deepEqual(menu.unavailablePanelItems(), [
    fillUnsupportedOnNewPanel(DispatchableType.copilot),
    fillUnsupportedOnNewPanel(DispatchableType.antigravity),
  ]);
});

test('inverting the method back to Submit makes every dispatch panel available', async () => {
  const menu = renderDispatchMenu({ settingsByWorkflow: fillingImplement() });
  await menu.expand();
  await menu.user.keyboard('{Alt>}');
  assert.deepEqual(menu.unavailablePanelItems(), []);
});

test('the preview shows the instruction text and dispatch method for the dispatch panel under the cursor', async () => {
  const menu = renderDispatchMenu();
  await menu.expand('triage');
  fireEvent.mouseMove(menu.panelItems('triage')[dispatchableTypes.indexOf(DispatchableType.codex)]);
  assert.deepEqual(shownTextParts(menu.preview('triage')), ['$triage look at …#7', t(dispatchMethodLabels.submit)]);
});

test('an expanded command marks the dispatch panel it was last dispatched to, and the cursor starts there', async () => {
  const menu = renderDispatchMenu({ lastDispatchPanels: lastDispatchedToEphemeralCodex });
  await menu.expand();
  const marked = menu.panelItems().filter(item => shownTextParts(item).includes(t('lastDispatchPanel')));
  assert.deepEqual([marked, menu.cursorItem()], [[menu.panelItems()[ephemeralCodexIndex]], marked[0]]);
});

test('a moved cursor stays where it was moved, while the last dispatch panel stays marked', async () => {
  const menu = renderDispatchMenu({ lastDispatchPanels: lastDispatchedToEphemeralCodex });
  await menu.expand();
  fireEvent.mouseMove(menu.panelItems()[2]);
  const marked = menu.panelItems().filter(item => shownTextParts(item).includes(t('lastDispatchPanel')));
  assert.deepEqual([marked, menu.cursorItem()], [[menu.panelItems()[ephemeralCodexIndex]], menu.panelItems()[2]]);
});

test('a command never dispatched, or last dispatched to a panel that is gone, marks no dispatch panel and starts the cursor on the first', async () => {
  const lastDispatchedToGonePanel = new Map([['matt/implement', { kind: 'existing', panelId: 'gone' } as const]]);
  for (const lastDispatchPanels of [new Map(), lastDispatchedToGonePanel]) {
    const menu = renderDispatchMenu({ lastDispatchPanels });
    await menu.expand();
    const marked = menu.panelItems().filter(item => shownTextParts(item).includes(t('lastDispatchPanel')));
    assert.deepEqual([marked, menu.cursorItem()], [[], menu.panelItems()[0]]);
    cleanup();
  }
});
