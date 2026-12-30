import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDispatchMenu, type DispatchMenuState } from '../app/renderer/dispatch/dispatch-menu';
import { buildDefaultSettingsByWorkflow } from '#packages/dispatch/workflows';
import { dispatchableTypes } from '#packages/dispatch/availability';
import type { PanelType } from '#shared/panel-types';
import type { PanelView } from '#shared/model';
import type { RunState } from '#shared/run';
import { encodeMessage, toNestedMessage } from '#shared/messages';

const panelWithRun = (id: string, type: PanelType, state: RunState = 'running'): PanelView => ({
  id,
  type,
  run: { id: `run-${id}`, projectId: 'project', panelId: id, state },
});
const project = {
  residentPanels: [panelWithRun('resident-claude', 'claude'), panelWithRun('stopped-codex', 'codex', 'stopped')],
  ephemeralPanels: [panelWithRun('ephemeral-codex', 'codex', 'starting'), panelWithRun('shell', 'terminal')],
};
const stateWith = (overrides: Partial<DispatchMenuState> = {}): DispatchMenuState => ({
  project,
  settingsByWorkflow: buildDefaultSettingsByWorkflow(),
  lastDispatchPanelsByCommand: new Map(),
  expandedCommandKey: 'matt/implement',
  panelCursor: undefined,
  invertMethod: false,
  issue: { number: 7 },
  ...overrides,
});

test('an expanded command lists a new panel of each dispatchable type, then the live dispatchable panels, resident first', () => {
  assert.deepEqual(
    presentDispatchMenu(stateWith()).dispatchPanels.map(({ dispatchPanel, resident }) => [dispatchPanel, resident]),
    [
      ...dispatchableTypes.map(panelType => [{ kind: 'new', panelType }, false]),
      [{ kind: 'existing', panelId: 'resident-claude' }, true],
      [{ kind: 'existing', panelId: 'ephemeral-codex' }, false],
    ],
  );
});

test('with no command expanded the menu lists no dispatch panels', () => {
  assert.deepEqual(presentDispatchMenu(stateWith({ expandedCommandKey: undefined })).dispatchPanels, []);
});

const fillingImplement = () => {
  const settingsByWorkflow = buildDefaultSettingsByWorkflow();
  settingsByWorkflow.matt.commands.implement = { method: 'fill' };
  return settingsByWorkflow;
};
const shownMethods = (state: DispatchMenuState) =>
  presentDispatchMenu(state)
    .commands.filter(({ command }) => ['to-spec', 'implement'].includes(command.id))
    .map(({ key, method }) => [key, method]);

test("each command of an enabled workflow shows the dispatch method configured for it, in the workflow's order", () => {
  assert.deepEqual(shownMethods(stateWith({ settingsByWorkflow: fillingImplement() })), [
    ['matt/to-spec', 'submit'],
    ['matt/implement', 'fill'],
  ]);
});

test('while the method is inverted each command shows the other dispatch method', () => {
  assert.deepEqual(shownMethods(stateWith({ settingsByWorkflow: fillingImplement(), invertMethod: true })), [
    ['matt/to-spec', 'fill'],
    ['matt/implement', 'submit'],
  ]);
});

test('with no workflow enabled the menu lists no commands and no dispatch panels', () => {
  const settingsByWorkflow = buildDefaultSettingsByWorkflow();
  settingsByWorkflow.matt.enabled = false;
  const menu = presentDispatchMenu(stateWith({ settingsByWorkflow }));
  assert.deepEqual([menu.commands, menu.dispatchPanels], [[], []]);
});

const unavailableReasons = (state: DispatchMenuState) =>
  presentDispatchMenu(state).dispatchPanels.flatMap(({ dispatchPanel, availability }) =>
    availability.kind === 'unavailable' ? [[dispatchPanel, availability.reason]] : [],
  );
const fillUnsupportedOnNewPanel = (panelType: string) => ({
  id: 'dispatchMethodUnsupported',
  values: {
    panelType,
    method: toNestedMessage(encodeMessage('methodFill')),
    target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
  },
});

test('under Fill a new panel of a type that does not declare Fill for a new panel is unavailable, naming the type, the method and the panel kind', () => {
  assert.deepEqual(unavailableReasons(stateWith({ settingsByWorkflow: fillingImplement() })), [
    [{ kind: 'new', panelType: 'copilot' }, fillUnsupportedOnNewPanel('GitHub Copilot')],
    [{ kind: 'new', panelType: 'antigravity' }, fillUnsupportedOnNewPanel('Antigravity')],
  ]);
});

test('inverting the method back to Submit makes every dispatch panel available', () => {
  assert.deepEqual(unavailableReasons(stateWith({ settingsByWorkflow: fillingImplement(), invertMethod: true })), []);
});

test('the preview shows the instruction text and dispatch method for the dispatch panel under the cursor', () => {
  const triaging = { expandedCommandKey: 'matt/triage', panelCursor: dispatchableTypes.indexOf('codex') };
  assert.deepEqual(presentDispatchMenu(stateWith(triaging)).preview, {
    kind: 'available',
    instruction: { skill: 'triage', text: '$triage look at …#7', method: 'submit' },
  });
});

const lastDispatchedToEphemeralCodex = new Map([
  ['matt/implement', { kind: 'existing', panelId: 'ephemeral-codex' } as const],
]);

test('an expanded command marks the dispatch panel it was last dispatched to, and the cursor starts there', () => {
  const menu = presentDispatchMenu(stateWith({ lastDispatchPanelsByCommand: lastDispatchedToEphemeralCodex }));
  const ephemeralCodexIndex = dispatchableTypes.length + 1;
  assert.deepEqual([menu.lastDispatchPanelIndex, menu.panelCursor], [ephemeralCodexIndex, ephemeralCodexIndex]);
});

test('a moved cursor stays where it was moved, while the last dispatch panel stays marked', () => {
  const menu = presentDispatchMenu(
    stateWith({ lastDispatchPanelsByCommand: lastDispatchedToEphemeralCodex, panelCursor: 2 }),
  );
  assert.deepEqual([menu.lastDispatchPanelIndex, menu.panelCursor], [dispatchableTypes.length + 1, 2]);
});

test('a command never dispatched, or last dispatched to a panel that is gone, marks no dispatch panel and starts the cursor on the first', () => {
  const lastDispatchedToGonePanel = new Map([['matt/implement', { kind: 'existing', panelId: 'gone' } as const]]);
  const shown = [new Map(), lastDispatchedToGonePanel].map(lastDispatchPanelsByCommand => {
    const menu = presentDispatchMenu(stateWith({ lastDispatchPanelsByCommand }));
    return [menu.lastDispatchPanelIndex, menu.panelCursor];
  });
  assert.deepEqual(shown, [
    [undefined, 0],
    [undefined, 0],
  ]);
});
