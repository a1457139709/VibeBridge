import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDispatchMenu, type DispatchMenuState } from '../app/renderer/dispatch/dispatch-menu';
import { buildDefaultSettingsByWorkflow, listDispatchCommands } from '#packages/dispatch/domain';
import type { PanelView } from '#shared/model';

const panel: PanelView = {
  id: 'open-codex',
  type: 'codex',
  run: { id: 'run', projectId: 'project', panelId: 'open-codex', state: 'running' },
};
const listCommands = (invertMethod = false) =>
  listDispatchCommands({
    settingsByWorkflow: buildDefaultSettingsByWorkflow(),
    panels: [panel],
    issueNumber: 7,
    invertMethod,
  });
const [firstCommand, secondCommand] = listCommands();
const openPanelIndex = firstCommand.options.findIndex(option => option.panel === panel);
type ListedMenuState = DispatchMenuState<ReturnType<typeof listCommands>[number]>;
const stateWith = (overrides: Partial<ListedMenuState> = {}): ListedMenuState => ({
  commands: listCommands(),
  lastDispatchPanelKeysByCommand: new Map(),
  expandedCommandKey: firstCommand.key,
  panelCursor: undefined,
  ...overrides,
});
const lastDispatchedToOpenPanel = new Map([[firstCommand.key, firstCommand.options[openPanelIndex].key]]);

test('with no command expanded, or an expanded command no longer listed, the menu shows no dispatch panels', () => {
  for (const state of [stateWith({ expandedCommandKey: undefined }), stateWith({ commands: [] })]) {
    const menu = presentDispatchMenu(state);
    assert.deepEqual([menu.expandedCommand, menu.options, menu.cursorOption], [undefined, [], undefined]);
  }
});

test('an expanded command shows its own options, with the first under the cursor', () => {
  const menu = presentDispatchMenu(stateWith({ expandedCommandKey: secondCommand.key }));
  assert.equal(menu.expandedCommand?.key, secondCommand.key);
  assert.deepEqual(menu.options, secondCommand.options);
  assert.deepEqual([menu.panelCursor, menu.cursorOption], [0, secondCommand.options[0]]);
});

test('an expanded command marks the dispatch panel it was last dispatched to, and the cursor starts there', () => {
  const menu = presentDispatchMenu(stateWith({ lastDispatchPanelKeysByCommand: lastDispatchedToOpenPanel }));
  assert.deepEqual([menu.lastDispatchPanelIndex, menu.panelCursor], [openPanelIndex, openPanelIndex]);
});

test('a moved cursor stays where it was moved, while the last dispatch panel stays marked', () => {
  const menu = presentDispatchMenu(
    stateWith({ lastDispatchPanelKeysByCommand: lastDispatchedToOpenPanel, panelCursor: 2 }),
  );
  assert.deepEqual([menu.lastDispatchPanelIndex, menu.panelCursor], [openPanelIndex, 2]);
  assert.equal(menu.cursorOption?.key, firstCommand.options[2].key);
});

test('a command never dispatched, or last dispatched to a panel that is gone, marks no dispatch panel and starts the cursor on the first', () => {
  for (const lastDispatchPanelKeysByCommand of [new Map(), new Map([[firstCommand.key, 'gone']])]) {
    const menu = presentDispatchMenu(stateWith({ lastDispatchPanelKeysByCommand }));
    assert.deepEqual([menu.lastDispatchPanelIndex, menu.panelCursor], [undefined, 0]);
  }
});

test('inverting the method moves neither the expanded command, the cursor nor the last dispatch panel', () => {
  const readPositions = (invertMethod: boolean) => {
    const menu = presentDispatchMenu(
      stateWith({
        commands: listCommands(invertMethod),
        lastDispatchPanelKeysByCommand: lastDispatchedToOpenPanel,
        panelCursor: 1,
      }),
    );
    return [menu.expandedCommand?.key, menu.cursorOption?.key, menu.lastDispatchPanelIndex];
  };
  assert.deepEqual(readPositions(true), readPositions(false));
});

const listHeadings = (commands: { key: string; workflowTitle: string }[]) =>
  presentDispatchMenu({
    commands: commands.map(command => ({ ...command, options: [] })),
    lastDispatchPanelKeysByCommand: new Map(),
    expandedCommandKey: undefined,
    panelCursor: undefined,
  }).commands.map(command => command.workflowHeading);

test('a single enabled workflow has no heading', () => {
  assert.deepEqual(
    listHeadings([
      { key: 'matt/to-spec', workflowTitle: 'Matt' },
      { key: 'matt/implement', workflowTitle: 'Matt' },
    ]),
    [undefined, undefined],
  );
});

test('several enabled workflows are each headed before their first command', () => {
  assert.deepEqual(
    listHeadings([
      { key: 'matt/to-spec', workflowTitle: 'Matt' },
      { key: 'matt/implement', workflowTitle: 'Matt' },
      { key: 'other/plan', workflowTitle: 'Other' },
      { key: 'other/build', workflowTitle: 'Other' },
    ]),
    ['Matt', undefined, 'Other', undefined],
  );
});
