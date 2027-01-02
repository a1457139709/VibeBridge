import { encodeMessage } from '#packages/localization/messages';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { SettingsModule } from '../index';
import { testDirectory } from '#test-support/directory';

async function writeShortcutConflict(directory: string) {
  const contents = JSON.stringify({
    theme: 'dark',
    defaultLayout: 'row',
    launchCommands: { codex: { command: 'custom-codex', args: ['custom'] } },
    shortcuts: {
      previousProject: 'Command+Shift+[',
      nextProject: 'Command+Shift+]',
      previousPanel: 'Command+[',
      nextPanel: 'Command+Shift+W',
      addPanel: 'Command+N',
      closePanel: 'Command+Shift+W',
      settings: 'Command+,',
    },
  });
  await writeFile(`${directory}/settings.json`, contents);
}
const storedSettings = async (directory: string) => JSON.parse(await readFile(`${directory}/settings.json`, 'utf8'));
const conflictFields = (settingsModule: SettingsModule) =>
  settingsModule.buildView().settingsConflicts.map(issue => [issue.category, issue.field]);

test('a settings conflict takes effect at startup, and quitting writes it back for the next startup to report again', async context => {
  const directory = await testDirectory(context, 'settings-conflict-startup');
  await writeShortcutConflict(directory);
  let settingsModule = await SettingsModule.open(directory);
  const settings = settingsModule.currentSettings;
  assert.equal(settings.shortcuts.closePanel, 'Command+Shift+W');
  assert.equal(settings.shortcuts.nextPanel, 'Command+Shift+W');
  assert.equal(settings.launchCommands.codex.command, 'custom-codex');
  assert.equal(settingsModule.readFailure, undefined);
  assert.deepEqual(conflictFields(settingsModule), [
    ['shortcuts', 'shortcuts.nextPanel'],
    ['shortcuts', 'shortcuts.closePanel'],
  ]);
  await settingsModule.writeBackAndRefuseSaves();
  assert.deepEqual(await storedSettings(directory), settings);
  settingsModule = await SettingsModule.open(directory);
  assert.deepEqual(conflictFields(settingsModule), [
    ['shortcuts', 'shortcuts.nextPanel'],
    ['shortcuts', 'shortcuts.closePanel'],
  ]);
});

test('a settings conflict blocks saving its own category but not the others', async context => {
  const directory = await testDirectory(context, 'settings-conflict-other-category');
  await writeShortcutConflict(directory);
  let settingsModule = await SettingsModule.open(directory);
  assert.ok((await settingsModule.save({ theme: 'light' })).ok);
  assert.equal(settingsModule.currentSettings.theme, 'light');
  assert.equal((await storedSettings(directory)).theme, 'light');
  assert.equal(settingsModule.buildView().settingsConflicts.length, 2);
  const unresolved = await settingsModule.save({ shortcuts: settingsModule.currentSettings.shortcuts });
  assert.ok(!unresolved.ok && unresolved.kind === 'validation');
  assert.deepEqual(
    unresolved.problems.map(issue => [issue.field, issue.code]),
    [
      ['shortcuts.nextPanel', 'conflict'],
      ['shortcuts.closePanel', 'conflict'],
    ],
  );
  await settingsModule.writeBackAndRefuseSaves();
  settingsModule = await SettingsModule.open(directory);
  assert.equal(settingsModule.buildView().settingsConflicts.length, 2);
  assert.equal(settingsModule.currentSettings.theme, 'light');
});

test('saving settings that resolve a settings conflict clears it', async context => {
  const directory = await testDirectory(context, 'settings-conflict-resolved');
  await writeShortcutConflict(directory);
  let settingsModule = await SettingsModule.open(directory);
  const shortcuts = { ...settingsModule.currentSettings.shortcuts, nextPanel: 'Command+K' };
  assert.ok((await settingsModule.save({ shortcuts })).ok);
  assert.deepEqual(settingsModule.buildView().settingsConflicts, []);
  assert.deepEqual((await storedSettings(directory)).shortcuts, shortcuts);
  await settingsModule.writeBackAndRefuseSaves();
  settingsModule = await SettingsModule.open(directory);
  assert.deepEqual(settingsModule.buildView().settingsConflicts, []);
  assert.deepEqual(settingsModule.currentSettings.shortcuts, shortcuts);
  assert.equal(settingsModule.currentSettings.theme, 'dark');
});

test('empty Agent commands return field errors while failed partial saves retain every effective category', async context => {
  const directory = await testDirectory(context, 'settings-drafts-validation');
  const settingsModule = await SettingsModule.open(directory);
  const before = structuredClone(settingsModule.currentSettings);
  assert.deepEqual(
    await settingsModule.save({
      launchCommands: { ...before.launchCommands, codex: { command: '  ', args: [] } },
    }),
    {
      ok: false,
      kind: 'validation',
      problems: [
        {
          category: 'launchCommands',
          field: 'launchCommands.codex.command',
          code: 'required',
          message: encodeMessage('commandRequired'),
        },
      ],
    },
  );
  const invalid = await settingsModule.save({ shortcuts: { ...before.shortcuts, closePanel: 'Shift+W' } });
  assert.ok(!invalid.ok && invalid.kind === 'validation');
  assert.equal(invalid.problems[0].field, 'shortcuts.closePanel');
  assert.equal(invalid.problems[0].code, 'invalid');
  assert.deepEqual(settingsModule.currentSettings, before);
  await settingsModule.save({ theme: 'light', defaultLayout: 'column' });
  await settingsModule.save({ shortcuts: { ...before.shortcuts, closePanel: 'Command+K' } });
  assert.deepEqual(settingsModule.currentSettings, {
    ...before,
    theme: 'light',
    defaultLayout: 'column',
    shortcuts: { ...before.shortcuts, closePanel: 'Command+K' },
  });
  const saved = structuredClone(settingsModule.currentSettings);
  await rm(`${directory}/settings.json`);
  await mkdir(`${directory}/settings.json`);
  const validCommand = { command: '/not-installed-but-valid', args: [] };
  assert.deepEqual(await settingsModule.save({ launchCommands: { ...before.launchCommands, pi: validCommand } }), {
    ok: false,
    kind: 'storage',
    message: encodeMessage('settingsWriteFailed'),
  });
  assert.deepEqual(settingsModule.currentSettings, saved);
  await rm(`${directory}/settings.json`, { recursive: true });
});
