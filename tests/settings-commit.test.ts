import { encodeMessage } from '../app/packages/localization/messages';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, readFile } from 'node:fs/promises';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';

test('a settings submission reports every field problem and commits none of its categories', async context => {
  const directory = await testDirectory(context, 'settings-commit-validation');
  const workbench = await Workbench.open(directory);
  try {
    const before = workbench.buildSnapshot().settings;
    await workbench.settings.save(before);
    const original = await readFile(`${directory}/settings.json`, 'utf8');
    const result = await workbench.settings.save({
      launchCommands: { ...before.launchCommands, codex: { command: '', args: [] }, pi: { command: '  ', args: [] } },
      theme: 'dark',
      shortcuts: { ...before.shortcuts, nextPanel: 'Command+C', closePanel: 'Shift+W', settings: 'Command+N' },
    });
    assert.equal(result.ok, false);
    if (result.ok || result.kind !== 'validation') assert.fail('Expected field problems');
    assert.deepEqual(
      result.issues.map(issue => [issue.category, issue.field, issue.code]),
      [
        ['launchCommands', 'launchCommands.codex.command', 'required'],
        ['launchCommands', 'launchCommands.pi.command', 'required'],
        ['shortcuts', 'shortcuts.closePanel', 'invalid'],
        ['shortcuts', 'shortcuts.nextPanel', 'conflict'],
        ['shortcuts', 'shortcuts.addPanel', 'conflict'],
        ['shortcuts', 'shortcuts.settings', 'conflict'],
      ],
    );
    assert.deepEqual(workbench.buildSnapshot().settings, before);
    assert.equal(await readFile(`${directory}/settings.json`, 'utf8'), original);
    const saved = await workbench.settings.save({
      launchCommands: { ...before.launchCommands, pi: { command: '/unavailable-but-valid', args: [] } },
      theme: 'dark',
    });
    assert.equal(saved.ok, true);
    assert.equal(workbench.buildSnapshot().settings.theme, 'dark');
    assert.equal(workbench.buildSnapshot().settings.launchCommands.pi.command, '/unavailable-but-valid');
  } finally {
    await workbench.quit();
  }
});

test('a real whole-submission write failure preserves the file and current settings, then retries as one commit', async context => {
  const directory = await testDirectory(context, 'settings-commit-storage');
  let workbench = await Workbench.open(directory);
  try {
    const before = workbench.buildSnapshot().settings;
    await workbench.settings.save(before);
    const original = await readFile(`${directory}/settings.json`, 'utf8');
    const patch = {
      language: 'zh-CN' as const,
      launchCommands: { ...before.launchCommands, pi: { command: '/new-pi', args: ['new'] } },
      theme: 'dark' as const,
      defaultLayout: 'column' as const,
      shortcuts: { ...before.shortcuts, nextPanel: 'Command+K' },
    };
    await chmod(`${directory}/settings.json`, 0o400);
    await chmod(directory, 0o500);
    try {
      assert.deepEqual(await workbench.settings.save(patch), {
        ok: false,
        kind: 'storage',
        message: encodeMessage('settingsWriteFailed'),
      });
      assert.deepEqual(workbench.buildSnapshot().settings, before);
      assert.equal(await readFile(`${directory}/settings.json`, 'utf8'), original);
    } finally {
      await chmod(directory, 0o700);
      await chmod(`${directory}/settings.json`, 0o600);
    }
    const result = await workbench.settings.save(patch);
    assert.deepEqual(result, { ok: true, settings: { ...before, ...patch } });
    await workbench.quit();
    workbench = await Workbench.open(directory);
    assert.deepEqual(workbench.buildSnapshot().settings, { ...before, ...patch });
  } finally {
    await workbench.quit();
  }
});
