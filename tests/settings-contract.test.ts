import { encodeMessage } from '#packages/localization/messages';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { fromAny } from '@total-typescript/shoehorn';
import { ignoreCleanupFailure } from '#shared/caught-error';
import { panelTypeDefinitions, buildPanelTypeRecord } from '#packages/panel-types/index';

const mattCommands = [
  'grill-with-docs',
  'to-spec',
  'to-tickets',
  'implement',
  'implement-spec',
  'wayfinder',
  'triage',
  'diagnosing-bugs',
  'tdd',
  'prototype',
  'research',
  'grill-me',
];
const mattMethods = (method: 'submit' | 'fill') => Object.fromEntries(mattCommands.map(id => [id, { method }]));
const storedSettings = async (directory: string) => JSON.parse(await readFile(`${directory}/settings.json`, 'utf8'));

test('missing and invalid settings values fall back to their defaults field by field', async context => {
  const directory = await testDirectory(context, 'settings-contract-fallback');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      language: 'fr',
      theme: 'dark',
      defaultLayout: 42,
      sidebarCoexistence: 'float',
      detailCoexistence: 'beside',
      launchCommands: {
        codex: { command: '  ', args: ['--yes'] },
        claude: { command: ' custom-claude ', args: ['--a', 7] },
        pi: 'pi',
      },
      shortcuts: { nextPanel: 'Command+K', closePanel: 'Shift+W', addPanel: null },
    }),
  );
  const workbench = await Workbench.open(directory);
  try {
    const { settings, errors, settingsConflicts } = workbench.buildSnapshot();
    assert.deepEqual(errors, []);
    assert.deepEqual(settingsConflicts, []);
    assert.deepEqual(settings, {
      language: 'en',
      theme: 'dark',
      defaultLayout: 'auto',
      sidebarCoexistence: 'squeeze',
      detailCoexistence: 'overlay',
      launchCommands: {
        ...buildPanelTypeRecord(type => ({ command: panelTypeDefinitions[type].defaultCommand, args: [] })),
        codex: { command: 'codex', args: ['--yes'] },
        claude: { command: ' custom-claude ', args: [] },
        pi: { command: 'pi', args: [] },
      },
      shortcuts: {
        previousProject: 'Command+Shift+[',
        nextProject: 'Command+Shift+]',
        previousPanel: 'Command+[',
        nextPanel: 'Command+K',
        maximizePanel: 'Command+Enter',
        expandPanel: 'Command+J',
        addPanel: 'Command+N',
        closePanel: 'Command+Shift+W',
        settings: 'Command+,',
        toggleForgeSidebar: 'Command+Alt+B',
        openDispatchMenu: 'Command+D',
        locateDispatchedPanel: 'Command+L',
      },
      workflows: { matt: { enabled: true, commands: mattMethods('submit') } },
    });
  } finally {
    await workbench.quit();
  }
});

test('launch commands and shortcuts that are not objects fall back to their defaults as a whole', async context => {
  const directory = await testDirectory(context, 'settings-contract-category-fallback');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({ theme: 'light', launchCommands: ['codex'], shortcuts: 'Command+K' }),
  );
  const workbench = await Workbench.open(directory);
  try {
    const { settings, errors } = workbench.buildSnapshot();
    assert.deepEqual(errors, []);
    assert.equal(settings.theme, 'light');
    assert.equal(settings.sidebarCoexistence, 'squeeze');
    assert.deepEqual(settings.launchCommands.codex, { command: 'codex', args: [] });
    assert.equal(settings.shortcuts.nextPanel, 'Command+]');
  } finally {
    await workbench.quit();
  }
});

test('unknown keys at every level stay in settings.json across saves', async context => {
  const directory = await testDirectory(context, 'settings-contract-unknown-keys');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      fontSize: 14,
      launchCommands: {
        codex: { command: 'codex', args: [], env: { DEBUG: '1' } },
        gemini: { command: 'gemini', args: [] },
      },
      shortcuts: { oldAction: 'Command+J' },
    }),
  );
  let workbench = await Workbench.open(directory);
  try {
    const { launchCommands, shortcuts } = workbench.buildSnapshot().settings;
    assert.ok((await workbench.settings.save({ theme: 'dark' })).ok);
    assert.ok(
      (
        await workbench.settings.save({
          launchCommands: { ...launchCommands, claude: { command: 'custom-claude', args: [] } },
        })
      ).ok,
    );
    assert.ok((await workbench.settings.save({ shortcuts: { ...shortcuts, nextPanel: 'Command+K' } })).ok);
    await workbench.quit();
    const stored = await storedSettings(directory);
    assert.equal(stored.fontSize, 14);
    assert.deepEqual(stored.launchCommands.codex.env, { DEBUG: '1' });
    assert.deepEqual(stored.launchCommands.gemini, { command: 'gemini', args: [] });
    assert.equal(stored.launchCommands.claude.command, 'custom-claude');
    assert.equal(stored.shortcuts.oldAction, 'Command+J');
    assert.equal(stored.shortcuts.nextPanel, 'Command+K');
    workbench = await Workbench.open(directory);
    assert.equal(workbench.buildSnapshot().settings.theme, 'dark');
  } finally {
    await workbench.quit();
  }
});

test('launch commands stored under the earlier agents key are dropped on open, keeping every other setting', async context => {
  const directory = await testDirectory(context, 'settings-contract-dropped-agents');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({ fontSize: 14, theme: 'dark', agents: { codex: { command: 'custom-codex', args: [] } } }),
  );
  const workbench = await Workbench.open(directory);
  try {
    const { settings } = workbench.buildSnapshot();
    assert.equal(settings.theme, 'dark');
    assert.equal(settings.launchCommands.codex.command, panelTypeDefinitions.codex.defaultCommand);
    assert.ok((await workbench.settings.save({ language: 'zh-CN' })).ok);
    const stored = await storedSettings(directory);
    assert.equal('agents' in stored, false);
    assert.equal(stored.fontSize, 14);
  } finally {
    await workbench.quit();
  }
});

test('dispatch methods stored under the earlier delivery key are dropped on open, keeping every other setting', async context => {
  const directory = await testDirectory(context, 'settings-contract-dropped-delivery');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      theme: 'dark',
      workflows: {
        matt: { enabled: false, commands: { 'to-spec': { delivery: 'fill', pinned: true }, tdd: { method: 'fill' } } },
      },
    }),
  );
  const workbench = await Workbench.open(directory);
  try {
    const { settings } = workbench.buildSnapshot();
    assert.equal(settings.theme, 'dark');
    assert.equal(settings.workflows.matt.enabled, false);
    assert.deepEqual(settings.workflows.matt.commands['to-spec'], { method: 'submit', pinned: true });
    assert.deepEqual(settings.workflows.matt.commands.tdd, { method: 'fill' });
    assert.ok((await workbench.settings.save({ language: 'zh-CN' })).ok);
    const stored = await storedSettings(directory);
    assert.equal(stored.theme, 'dark');
    assert.deepEqual(stored.workflows.matt.commands['to-spec'], { method: 'submit', pinned: true });
    assert.deepEqual(stored.workflows.matt.commands.tdd, { method: 'fill' });
  } finally {
    await workbench.quit();
  }
});

test('the earlier delivery key stays on a command the workbench does not know', async context => {
  const directory = await testDirectory(context, 'settings-contract-unknown-command-delivery');
  const retro = { delivery: 'fill', pinned: true };
  await writeFile(`${directory}/settings.json`, JSON.stringify({ workflows: { matt: { commands: { retro } } } }));
  const workbench = await Workbench.open(directory);
  try {
    assert.deepEqual(workbench.buildSnapshot().settings.workflows.matt.commands.retro, retro);
    assert.ok((await workbench.settings.save({ language: 'zh-CN' })).ok);
    assert.deepEqual((await storedSettings(directory)).workflows.matt.commands.retro, retro);
  } finally {
    await workbench.quit();
  }
});

test('workflow settings are read in one key order, whatever order they are stored in', async context => {
  const directory = await testDirectory(context, 'settings-contract-workflow-key-order');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      workflows: {
        pstack: { enabled: true },
        matt: {
          note: 'mine',
          commands: { retro: { method: 'fill' }, tdd: { pinned: true, delivery: 'fill', method: 'fill' } },
          enabled: false,
        },
      },
    }),
  );
  const workbench = await Workbench.open(directory);
  try {
    assert.equal(
      JSON.stringify(workbench.buildSnapshot().settings.workflows),
      JSON.stringify({
        matt: {
          enabled: false,
          commands: { ...mattMethods('submit'), tdd: { method: 'fill', pinned: true }, retro: { method: 'fill' } },
          note: 'mine',
        },
        pstack: { enabled: true },
      }),
    );
  } finally {
    await workbench.quit();
  }
});

test('a settings file that is not a JSON object fails to read and is never overwritten', async context => {
  for (const [name, contents] of [
    ['settings-contract-syntax', '{"theme": "dark",'],
    ['settings-contract-array', '["dark"]'],
  ]) {
    const directory = await testDirectory(context, name);
    await writeFile(`${directory}/settings.json`, contents);
    const workbench = await Workbench.open(directory);
    try {
      assert.match(workbench.buildSnapshot().errors.join('\n'), /settingsReadFailed/);
      assert.equal(workbench.buildSnapshot().settings.theme, 'system');
      assert.deepEqual(await workbench.settings.save({ theme: 'dark' }), {
        ok: false,
        kind: 'storage',
        message: encodeMessage('settingsUnreadable'),
      });
      await assert.rejects(workbench.quit(), /settingsUnreadable/);
      assert.equal(await readFile(`${directory}/settings.json`, 'utf8'), contents);
    } finally {
      await ignoreCleanupFailure(workbench.quit());
    }
  }
});

test('the sidebar and detail coexistence chosen in Appearance are saved and read back', async context => {
  const directory = await testDirectory(context, 'settings-contract-sidebar-coexistence');
  let workbench = await Workbench.open(directory);
  try {
    assert.equal(workbench.buildSnapshot().settings.sidebarCoexistence, 'squeeze');
    assert.equal(
      workbench.buildSnapshot().settings.detailCoexistence,
      'overlay',
      'a detail overlays by default, so opening it resizes no terminal',
    );
    assert.ok((await workbench.settings.save({ sidebarCoexistence: 'overlay', detailCoexistence: 'squeeze' })).ok);
    await workbench.quit();
    const stored = await storedSettings(directory);
    assert.equal(stored.sidebarCoexistence, 'overlay');
    assert.equal(stored.detailCoexistence, 'squeeze');
    workbench = await Workbench.open(directory);
    assert.equal(workbench.buildSnapshot().settings.sidebarCoexistence, 'overlay');
    assert.equal(workbench.buildSnapshot().settings.detailCoexistence, 'squeeze');
    const invalid = await workbench.settings.save({ sidebarCoexistence: fromAny('float') });
    assert.equal(invalid.ok, false);
    const invalidDetail = await workbench.settings.save({ detailCoexistence: fromAny('beside') });
    assert.equal(invalidDetail.ok, false);
  } finally {
    await workbench.quit();
  }
});

test('workflows turn Matt on with every command submitted, and invalid workflow values fall back value by value', async context => {
  const directory = await testDirectory(context, 'settings-contract-workflow-fallback');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      workflows: {
        matt: {
          enabled: 'yes',
          commands: {
            'to-spec': { method: 'fill' },
            tdd: { method: 'paste' },
            implement: 'fill',
            research: { method: 'fill' },
          },
        },
      },
    }),
  );
  let workbench = await Workbench.open(directory);
  try {
    const { settings, errors } = workbench.buildSnapshot();
    assert.deepEqual(errors, []);
    assert.deepEqual(settings.workflows, {
      matt: {
        enabled: true,
        commands: { ...mattMethods('submit'), 'to-spec': { method: 'fill' }, research: { method: 'fill' } },
      },
    });
    await workbench.quit();
    for (const workflows of [['matt'], { matt: 'off' }, { matt: { enabled: false, commands: 'fill' } }]) {
      await writeFile(`${directory}/settings.json`, JSON.stringify({ workflows }));
      workbench = await Workbench.open(directory);
      assert.equal(
        workbench.buildSnapshot().settings.workflows.matt.enabled,
        !('matt' in workflows && typeof workflows.matt === 'object'),
      );
      assert.deepEqual(workbench.buildSnapshot().settings.workflows.matt.commands, mattMethods('submit'));
      await workbench.quit();
    }
  } finally {
    await workbench.quit();
  }
});

test('workflow choices are saved and read back, unknown workflows and commands stay, and invalid ones are refused', async context => {
  const directory = await testDirectory(context, 'settings-contract-workflows');
  await writeFile(
    `${directory}/settings.json`,
    JSON.stringify({
      workflows: {
        pstack: { enabled: true, commands: { poteto: { method: 'fill' } } },
        matt: {
          enabled: true,
          note: 'mine',
          commands: { retro: { method: 'fill' }, tdd: { method: 'submit', pinned: true } },
        },
      },
    }),
  );
  let workbench = await Workbench.open(directory);
  try {
    const { workflows } = workbench.buildSnapshot().settings;
    const saved = {
      ...workflows,
      matt: {
        ...workflows.matt,
        enabled: false,
        commands: { ...workflows.matt.commands, wayfinder: { method: 'fill' as const } },
      },
    };
    assert.ok((await workbench.settings.save({ workflows: saved })).ok);
    await workbench.quit();
    const stored = (await storedSettings(directory)).workflows;
    assert.deepEqual(stored.pstack, { enabled: true, commands: { poteto: { method: 'fill' } } });
    assert.equal(stored.matt.note, 'mine');
    assert.deepEqual(stored.matt.commands.retro, { method: 'fill' });
    assert.deepEqual(stored.matt.commands.tdd, { method: 'submit', pinned: true });
    workbench = await Workbench.open(directory);
    assert.equal(workbench.buildSnapshot().settings.workflows.matt.enabled, false);
    assert.equal(workbench.buildSnapshot().settings.workflows.matt.commands.wayfinder.method, 'fill');
    assert.equal(workbench.buildSnapshot().settings.workflows.matt.commands['to-spec'].method, 'submit');
    const invalid = await workbench.settings.save({
      workflows: {
        ...saved,
        matt: { ...saved.matt, commands: { ...saved.matt.commands, tdd: fromAny({ method: 'paste' }) } },
      },
    });
    assert.ok(!invalid.ok && invalid.kind === 'validation');
    assert.deepEqual(
      invalid.problems.map(issue => [issue.category, issue.field]),
      [['workflows', 'workflows.matt.commands.tdd.method']],
    );
    assert.equal(workbench.buildSnapshot().settings.workflows.matt.commands.tdd.method, 'submit');
  } finally {
    await workbench.quit();
  }
});
