import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMessage } from '#packages/localization/messages';
import { testDirectory } from '#test-support/directory';
import { buildDefaultSettings } from '../domain';
import { findSettingsProblems } from '../draft';
import { SettingsModule } from '../index';
import { findShortcutAction, findShortcutConflicts, toShortcutBinding } from '../shortcuts';

test('shortcut recording uses physical keys, ignores composition and finds the bound action', () => {
  const key = { code: 'BracketLeft', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, isComposing: false };
  assert.equal(toShortcutBinding(key), 'Command+Shift+[');
  assert.equal(toShortcutBinding({ ...key, isComposing: true }), undefined);
  assert.equal(toShortcutBinding({ ...key, metaKey: false }), undefined);
  const { shortcuts } = buildDefaultSettings();
  assert.equal(findShortcutAction(shortcuts, key), 'previousProject');
  assert.equal(findShortcutAction(shortcuts, { ...key, isComposing: true }), undefined);
});

test('shortcuts that share a binding or take a system one conflict', () => {
  assert.deepEqual(
    findShortcutConflicts({
      ...buildDefaultSettings().shortcuts,
      previousPanel: 'Command+K',
      nextPanel: 'Command+K',
      addPanel: 'Command+C',
    }),
    [
      { binding: 'Command+K', actions: ['previousPanel', 'nextPanel'], systemAction: undefined },
      { binding: 'Command+C', actions: ['addPanel'], systemAction: encodeMessage('copy') },
    ],
  );
});

test('a shortcut needs one key after distinct modifiers in the recorded order', () => {
  const settings = buildDefaultSettings();
  const findNextPanelProblems = (nextPanel: string) =>
    findSettingsProblems({ ...settings, shortcuts: { ...settings.shortcuts, nextPanel } }).map(problem => [
      problem.field,
      problem.code,
    ]);
  assert.deepEqual(findNextPanelProblems('Command+Shift+K'), []);
  for (const binding of ['Shift+W', 'Shift+Command+W', 'Command+Command+W', 'Command+Escape', 'Command+k'])
    assert.deepEqual(findNextPanelProblems(binding), [['shortcuts.nextPanel', 'invalid']]);
});

test('shortcut conflicts name the existing action and retain effective bindings until a valid save', async context => {
  const directory = await testDirectory(context, 'settings-shortcuts');
  const settingsModule = await SettingsModule.open(directory);
  const original = structuredClone(settingsModule.currentSettings.shortcuts);
  const shortcuts = { ...original, nextPanel: 'Command+K' };
  await settingsModule.save({ shortcuts });
  assert.equal(settingsModule.currentSettings.shortcuts.nextPanel, 'Command+K');
  for (const [patch, message] of [
    [{ maximizePanel: 'Command+K' }, /nextPanel/],
    [{ expandPanel: 'Command+K' }, /nextPanel/],
    [{ expandPanel: 'Command+M' }, /minimize/],
    [{ previousPanel: 'Command+K' }, /nextPanel/],
    [{ nextPanel: 'Command+C' }, /copy/],
    [{ toggleForgeSidebar: 'Command+K' }, /nextPanel/],
    [{ openDispatchMenu: 'Command+K' }, /nextPanel/],
    [{ locateDispatchedPanel: 'Command+D' }, /openDispatchMenu/],
  ] as const) {
    const result = await settingsModule.save({ shortcuts: { ...shortcuts, ...patch } });
    assert.ok(!result.ok && result.kind === 'validation');
    assert.match(result.problems.map(issue => issue.message).join('；'), message);
    assert.deepEqual(settingsModule.currentSettings.shortcuts, shortcuts);
  }
  await settingsModule.save({ shortcuts: original });
  assert.deepEqual(settingsModule.currentSettings.shortcuts, original);
});
