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
const openPanelOptionIndex = firstCommand.options.findIndex(option => option.panel === panel);
type ListedMenuState = DispatchMenuState<ReturnType<typeof listCommands>[number]>;
const buildMenuState = (overrides: Partial<ListedMenuState> = {}): ListedMenuState => ({
  commands: listCommands(),
  lastDispatchPanelOptionKeysByCommand: new Map(),
  expandedCommandKey: firstCommand.key,
  optionCursor: undefined,
  ...overrides,
});
const lastDispatchedToOpenPanel = new Map([[firstCommand.key, firstCommand.options[openPanelOptionIndex].key]]);

test('with no command expanded, or an expanded command no longer listed, the menu shows no dispatch panels', () => {
  for (const state of [buildMenuState({ expandedCommandKey: undefined }), buildMenuState({ commands: [] })]) {
    const menu = presentDispatchMenu(state);
    assert.deepEqual([menu.expandedCommand, menu.options, menu.cursorOption], [undefined, [], undefined]);
  }
});

test('an expanded command shows its own options, with the first under the cursor', () => {
  const menu = presentDispatchMenu(buildMenuState({ expandedCommandKey: secondCommand.key }));
  assert.equal(menu.expandedCommand?.key, secondCommand.key);
  assert.deepEqual(menu.options, secondCommand.options);
  assert.deepEqual([menu.optionCursor, menu.cursorOption], [0, secondCommand.options[0]]);
});

test('an expanded command marks the dispatch panel it was last dispatched to, and the cursor starts there', () => {
  const menu = presentDispatchMenu(buildMenuState({ lastDispatchPanelOptionKeysByCommand: lastDispatchedToOpenPanel }));
  assert.deepEqual(
    [menu.lastDispatchPanelOptionIndex, menu.optionCursor],
    [openPanelOptionIndex, openPanelOptionIndex],
  );
});

test('a moved cursor stays where it was moved, while the last dispatch panel stays marked', () => {
  const menu = presentDispatchMenu(
    buildMenuState({ lastDispatchPanelOptionKeysByCommand: lastDispatchedToOpenPanel, optionCursor: 2 }),
  );
  assert.deepEqual([menu.lastDispatchPanelOptionIndex, menu.optionCursor], [openPanelOptionIndex, 2]);
  assert.equal(menu.cursorOption?.key, firstCommand.options[2].key);
});

test('a command never dispatched, or last dispatched to a panel that is gone, marks no dispatch panel and starts the cursor on the first', () => {
  for (const lastDispatchPanelOptionKeysByCommand of [new Map(), new Map([[firstCommand.key, 'gone']])]) {
    const menu = presentDispatchMenu(buildMenuState({ lastDispatchPanelOptionKeysByCommand }));
    assert.deepEqual([menu.lastDispatchPanelOptionIndex, menu.optionCursor], [undefined, 0]);
  }
});

test('inverting the method moves neither the expanded command, the cursor nor the last dispatch panel', () => {
  const buildPositions = (invertMethod: boolean) => {
    const menu = presentDispatchMenu(
      buildMenuState({
        commands: listCommands(invertMethod),
        lastDispatchPanelOptionKeysByCommand: lastDispatchedToOpenPanel,
        optionCursor: 1,
      }),
    );
    return [menu.expandedCommand?.key, menu.cursorOption?.key, menu.lastDispatchPanelOptionIndex];
  };
  assert.deepEqual(buildPositions(true), buildPositions(false));
});

const listHeadings = (commands: { key: string; workflowName: string }[]) =>
  presentDispatchMenu({
    commands: commands.map(command => ({ ...command, options: [] })),
    lastDispatchPanelOptionKeysByCommand: new Map(),
    expandedCommandKey: undefined,
    optionCursor: undefined,
  }).commands.map(command => command.workflowHeading);

test('a single enabled workflow has no heading', () => {
  assert.deepEqual(
    listHeadings([
      { key: 'matt/to-spec', workflowName: 'Matt' },
      { key: 'matt/implement', workflowName: 'Matt' },
    ]),
    [undefined, undefined],
  );
});

test('several enabled workflows are each headed before their first command', () => {
  assert.deepEqual(
    listHeadings([
      { key: 'matt/to-spec', workflowName: 'Matt' },
      { key: 'matt/implement', workflowName: 'Matt' },
      { key: 'other/plan', workflowName: 'Other' },
      { key: 'other/build', workflowName: 'Other' },
    ]),
    ['Matt', undefined, 'Other', undefined],
  );
});
