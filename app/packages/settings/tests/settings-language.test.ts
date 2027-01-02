import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createLocalization, languageSchema } from '#packages/localization/index';
import { testDirectory } from '#test-support/directory';
import { SettingsModule } from '../index';

test('new and legacy settings default to English, while saved Chinese survives reopening with existing settings', async context => {
  const directory = await testDirectory(context, 'language-persistence');
  let settingsModule = await SettingsModule.open(directory);
  assert.equal(settingsModule.currentSettings.language, 'en');
  const { language: _language, ...legacy } = structuredClone(settingsModule.currentSettings);
  await settingsModule.writeBackAndRefuseSaves();
  legacy.theme = 'dark';
  legacy.launchCommands.codex = { command: '/custom-codex', args: ['--custom'] };
  await writeFile(`${directory}/settings.json`, JSON.stringify(legacy));
  settingsModule = await SettingsModule.open(directory);
  assert.deepEqual(settingsModule.currentSettings, { ...legacy, language: 'en' });
  assert.equal((await settingsModule.save({ language: 'zh-CN' })).ok, true);
  assert.equal(settingsModule.currentSettings.language, 'zh-CN');
  await settingsModule.writeBackAndRefuseSaves();
  settingsModule = await SettingsModule.open(directory);
  assert.deepEqual(settingsModule.currentSettings, { ...legacy, language: 'zh-CN' });
});

test('a rejected whole settings submission retains the saved language and reports translatable field reasons', async context => {
  const directory = await testDirectory(context, 'language-validation');
  const settingsModule = await SettingsModule.open(directory);
  const before = structuredClone(settingsModule.currentSettings);
  const result = await settingsModule.save({
    language: 'zh-CN',
    theme: 'dark',
    launchCommands: { ...before.launchCommands, codex: { command: '', args: [] } },
  });
  assert.ok(!result.ok && result.kind === 'validation');
  assert.deepEqual(settingsModule.currentSettings, before);
  for (const language of languageSchema.options) {
    assert.equal(
      createLocalization(language).localizeText(result.problems[0].message),
      createLocalization(language).t('commandRequired'),
    );
  }
});
