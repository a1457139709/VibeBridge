import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Workbench } from '../app/main/workbench';
import { testDirectory } from './support/directory';
import { runsOf, storedProjects } from './support/panel-views';
import { testNode } from './support/test-node';
import { panelCounts } from './support/panel-counts';

test('saved preferences apply at their intended boundaries and manual edits apply on reopen', async context => {
  const directory = await testDirectory(context, 'settings-persistence');
  let workbench = await Workbench.open(directory, true);
  try {
    assert.equal(workbench.buildSnapshot().startupTheme, 'system');
    assert.equal(workbench.buildSnapshot().resolvedTheme, 'dark');
    const settings = workbench.buildSnapshot().settings;
    settings.launchCommands.codex = {
      command: testNode,
      args: [resolve('tests/fixtures/interactive.cjs')],
    };
    settings.launchCommands.claude = settings.launchCommands.codex;
    await workbench.settings.save(settings);
    const { project } = await workbench.createProject({
      name: 'Settings',
      directory,
      total: 2,
      counts: panelCounts({ codex: 2 }),
    });
    const runs = runsOf(workbench.buildSnapshot());
    assert.equal(runs.length, 2);
    assert.ok(runs.every(run => run.state === 'running'));
    const layout = {
      axis: 'row' as const,
      ratio: 0.7,
      first: { panel: project.residentPanels[1].id },
      second: { panel: project.residentPanels[0].id },
    };
    await workbench.saveLayout(project.id, layout);
    await Promise.all([
      workbench.settings.save({ language: 'zh-CN', theme: 'light', defaultLayout: 'column' }),
      workbench.settings.save({
        launchCommands: { ...settings.launchCommands, codex: { command: '/missing-agent', args: ['changed'] } },
      }),
    ]);
    assert.equal(workbench.buildSnapshot().resolvedTheme, 'dark');
    assert.equal(workbench.buildSnapshot().startupTheme, 'system');
    assert.deepEqual(runsOf(workbench.buildSnapshot()), runs);
    assert.deepEqual(workbench.buildSnapshot().projects[0].layout, layout);
    const added = await workbench.addPanel(project.id, 'codex');
    assert.equal(added.launch.outcome, 'failed');
    assert.deepEqual(runsOf(workbench.buildSnapshot()), runs);
    assert.deepEqual(storedProjects(workbench.buildSnapshot())[0], { ...project, layout });
    const nextDirectory = resolve(directory, 'next');
    await mkdir(nextDirectory);
    const next = await workbench.createProject({
      name: 'New layout',
      directory: nextDirectory,
      total: 2,
      counts: panelCounts({ claude: 2 }),
    });
    assert.equal(next.project.layout && 'axis' in next.project.layout && next.project.layout.axis, 'column');
    await workbench.quit();
    workbench = await Workbench.open(directory, true);
    assert.equal(workbench.buildSnapshot().resolvedTheme, 'light');
    assert.equal(workbench.buildSnapshot().settings.launchCommands.codex.command, '/missing-agent');
    assert.deepEqual(workbench.buildSnapshot().projects[0].layout, layout);
    await workbench.quit();
    await writeFile(
      resolve(directory, 'settings.json'),
      JSON.stringify({ ...workbench.buildSnapshot().settings, theme: 'dark' }),
    );
    workbench = await Workbench.open(directory, false);
    assert.equal(workbench.buildSnapshot().resolvedTheme, 'dark');
  } finally {
    await workbench.quit();
  }
});

test('shortcut conflicts name the existing action and retain effective bindings until a valid save', async context => {
  const directory = await testDirectory(context, 'settings-shortcuts');
  const workbench = await Workbench.open(directory);
  try {
    const original = workbench.buildSnapshot().settings.shortcuts;
    const shortcuts = { ...original, nextPanel: 'Command+K' };
    await workbench.settings.save({ shortcuts });
    assert.equal(workbench.buildSnapshot().settings.shortcuts.nextPanel, 'Command+K');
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
      const result = await workbench.settings.save({ shortcuts: { ...shortcuts, ...patch } });
      assert.ok(!result.ok && result.kind === 'validation');
      assert.match(result.issues.map(issue => issue.message).join('；'), message);
      assert.deepEqual(workbench.buildSnapshot().settings.shortcuts, shortcuts);
    }
    await workbench.settings.save({ shortcuts: original });
    assert.deepEqual(workbench.buildSnapshot().settings.shortcuts, original);
  } finally {
    await workbench.quit();
  }
});
