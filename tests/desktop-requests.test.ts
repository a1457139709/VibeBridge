import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopRequests } from '../app/shared/api';
import { buildDefaultSettings } from '../app/shared/settings/settings';

test('settings whose values a save rejects still reach the save, which reports each field', () => {
  const { launchCommands, shortcuts } = buildDefaultSettings();
  const patch = {
    launchCommands: { ...launchCommands, codex: { command: ' ', args: [] } },
    shortcuts: { ...shortcuts, settings: 'Q' },
  };
  assert.deepEqual(desktopRequests.saveSettings.arguments.parse([patch]), [patch]);
});

test('settings keys outside the current settings pass through, as reading settings keeps them', () => {
  const { workflows } = buildDefaultSettings();
  const patch = { workflows: { ...workflows, retired: { enabled: true, commands: {} } }, sound: 'on' };
  assert.deepEqual(desktopRequests.saveSettings.arguments.parse([patch]), [patch]);
});

for (const [request, args] of [
  ['saveSettings', [{ launchCommands: { codex: { command: 'codex', args: [] } } }]],
  ['saveSettings', [{ language: 'fr' }]],
  ['createProject', [{ name: 'Tools', directory: '/tools', panelCount: 1, panelCountsByType: { codex: 1 } }]],
  ['saveSidebar', ['toolbar', { visible: true, width: 240 }]],
  ['placePanelInLayout', ['project-a', { panelId: 'panel-a', layout: null }]],
  ['resizeRun', ['run-a', { cols: '80', rows: 24 }]],
  ['sendInput', ['run-a']],
  ['deleteProject', ['project-a', 'project-b']],
] as const) {
  test(`${request} arguments that are not the ones the contract gives it are refused: ${JSON.stringify(args)}`, () => {
    assert.equal(desktopRequests[request].arguments.safeParse(args).success, false);
  });
}

test('arguments the contract gives a request are read as sent', () => {
  const layout = { axis: 'row', ratio: 0.5, first: { panel: 'panel-a' }, second: { panel: 'panel-b' } };
  assert.deepEqual(desktopRequests.placePanelInLayout.arguments.parse(['project-a', { panelId: 'panel-a', layout }]), [
    'project-a',
    { panelId: 'panel-a', layout },
  ]);
  assert.deepEqual(desktopRequests.saveSidebar.arguments.parse(['forgeSidebar', { visible: false, width: 380 }]), [
    'forgeSidebar',
    { visible: false, width: 380 },
  ]);
});
