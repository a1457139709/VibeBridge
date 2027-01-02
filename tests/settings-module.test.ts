import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { SettingsModule, type SettingsChange } from '../app/main/settings/settings-module';
import { buildDefaultSettings } from '#packages/settings/index';
import { decodeMessage } from '#packages/localization/messages';
import { testDirectory } from './support/directory';

test('an unparsable settings file opens with default settings and reports the read failure', async context => {
  const directory = await testDirectory(context, 'settings-module-fallback');
  await writeFile(`${directory}/settings.json`, '{ not json');
  const settings = await SettingsModule.open(directory);
  assert.deepEqual(settings.currentSettings, buildDefaultSettings());
  const failure = decodeMessage(settings.readFailure ?? '');
  assert.equal(failure.kind === 'message' && failure.reference.id, 'settingsReadFailed');
});

test('a saved value is current at once and the change event names exactly the changed keys', async context => {
  const directory = await testDirectory(context, 'settings-module-change');
  const settings = await SettingsModule.open(directory);
  const changes: SettingsChange[] = [];
  settings.subscribe(change => changes.push(change));
  const result = await settings.save({ language: 'zh-CN', theme: 'system', defaultLayout: 'column' });
  assert.equal(result.ok, true);
  assert.equal(settings.currentSettings.language, 'zh-CN');
  assert.equal(settings.currentSettings.defaultLayout, 'column');
  assert.deepEqual(
    changes.map(change => change.keys),
    [['language', 'defaultLayout']],
  );
  assert.deepEqual(changes[0].settings, settings.currentSettings);
  await settings.save({ language: 'zh-CN' });
  assert.equal(changes.length, 1);
});

test('concurrent saves are written one at a time and each builds on the previous one', async context => {
  const directory = await testDirectory(context, 'settings-module-serial');
  const settings = await SettingsModule.open(directory);
  const changes: SettingsChange[] = [];
  settings.subscribe(change => changes.push(change));
  await Promise.all([settings.save({ language: 'zh-CN' }), settings.save({ defaultLayout: 'row' })]);
  assert.deepEqual(
    changes.map(change => change.keys),
    [['language'], ['defaultLayout']],
  );
  const reopened = await SettingsModule.open(directory);
  assert.equal(reopened.currentSettings.language, 'zh-CN');
  assert.equal(reopened.currentSettings.defaultLayout, 'row');
});

test('a failed write keeps the previous values and announces no change', async context => {
  const directory = await testDirectory(context, 'settings-module-failure');
  const settings = await SettingsModule.open(directory);
  await settings.save({ language: 'zh-CN' });
  const changes: SettingsChange[] = [];
  settings.subscribe(change => changes.push(change));
  await chmod(directory, 0o500);
  try {
    const result = await settings.save({ language: 'en' });
    assert.equal(result.ok === false && result.kind, 'storage');
  } finally {
    await chmod(directory, 0o700);
  }
  assert.equal(settings.currentSettings.language, 'zh-CN');
  assert.deepEqual(changes, []);
});

test('manual edits to the settings file apply on reopen', async context => {
  const directory = await testDirectory(context, 'settings-module-manual');
  await writeFile(`${directory}/settings.json`, JSON.stringify({ language: 'zh-CN', defaultLayout: 'column' }));
  const settings = await SettingsModule.open(directory);
  assert.equal(settings.readFailure, undefined);
  assert.equal(settings.currentSettings.language, 'zh-CN');
  assert.equal(settings.currentSettings.defaultLayout, 'column');
});

test('write-back waits for pending saves, writes the current settings, and refuses later saves', async context => {
  const directory = await testDirectory(context, 'settings-module-write-back');
  await writeFile(`${directory}/settings.json`, JSON.stringify({ language: 'zh-CN', defaultLayout: 42 }));
  const settings = await SettingsModule.open(directory);
  const pending = settings.save({ defaultLayout: 'row' });
  await settings.writeBackAndRefuseSaves();
  assert.equal((await pending).ok, true);
  assert.deepEqual(JSON.parse(await readFile(`${directory}/settings.json`, 'utf8')), {
    ...buildDefaultSettings(),
    language: 'zh-CN',
    defaultLayout: 'row',
  });
  const refused = await settings.save({ language: 'en' });
  assert.equal(refused.ok === false && refused.kind, 'unavailable');
  assert.equal(settings.currentSettings.language, 'zh-CN');
});
