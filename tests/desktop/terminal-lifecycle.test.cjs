const assert = require('node:assert/strict');
const { readFile, writeFile } = require('node:fs/promises');
const { panelViews } = require('./support/panel-views.cjs');
const dragging = require('./support/dragging.cjs');
const { t, named } = require('./support/localization.cjs');
const { choosePanelTypeExpression } = require('./support/panel-types.cjs');
const { startCollectingRunOutput, runOutputExpression } = require('./support/run-output.cjs');

const firstShellInput = 'first-shell-input';
const rowsExpression = panelId =>
  `(document.querySelector('[data-panel-id="${panelId}"] .xterm-rows')?.textContent ?? '')`;
const closeButton = panelId => named(`[data-panel-id="${panelId}"] button`, t('closePanel'));
const ended = pid => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    throw error;
  }
};
const fetchFirstProject = async evaluate => (await evaluate('window.workbench.fetchSnapshot()')).projects[0];
const runOf = async (evaluate, panelId) =>
  panelViews({ projects: [await fetchFirstProject(evaluate)] }).find(panel => panel.id === panelId)?.run;
const placedAt = async (measureGeometry, expectedGeometry) =>
  JSON.stringify(await measureGeometry(Object.keys(expectedGeometry))) === JSON.stringify(expectedGeometry);

module.exports = {
  async run(context) {
    const { evaluate, until, click, directory } = context;
    const { rect, geometry, press, hover, release } = dragging(context);
    await startCollectingRunOutput(evaluate);
    const created = await require('./support/project.cjs')(context, 'Terminal lifecycle', { Codex: 1 });
    const projectId = created.projects[0].id;
    const [agent] = created.projects[0].residentPanels.map(panel => panel.id);
    const brandOf = selector =>
      evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue('--brand')`);
    const agentBrand = await brandOf(`[data-panel-id="${agent}"]`);
    await until(
      async () => (await brandOf(`[data-panel-id="${agent}"] .xterm`)) === agentBrand,
      'the terminal inside the Agent panel keeps the Agent type colour',
    );
    const trayPanelIds = async () => (await fetchFirstProject(evaluate)).ephemeralPanels.map(panel => panel.id);
    const addReadyTerminal = async () => {
      const { panel } = await evaluate(`window.workbench.addPanel(${JSON.stringify(projectId)}, 'terminal')`);
      await until(
        async () => (await runOf(evaluate, panel.id))?.state === 'running',
        `terminal panel ${panel.id} running`,
      );
      const run = await runOf(evaluate, panel.id);
      await until(
        () => evaluate(`${runOutputExpression(run.id)}.includes(${JSON.stringify(`READY:${run.pid}`)})`),
        `stand-in shell of terminal panel ${panel.id} reported READY`,
      );
      return { panelId: panel.id, run };
    };

    const resident = await addReadyTerminal();
    const target = await rect(`[data-panel-id="${agent}"]`);
    const point = { x: Math.round(target.left + target.width * 0.1), y: Math.round(target.top + target.height / 2) };
    await press(`[data-tray-panel-id="${resident.panelId}"]`);
    await hover(point, t('splitPreview', { panelType: 'Terminal', side: t('sideLeft'), target: 'Codex' }));
    release(point);
    const expectedGeometry = { [resident.panelId]: [0, 0, 0.5, 1], [agent]: [0.5, 0, 0.5, 1] };
    await until(
      () => placedAt(geometry, expectedGeometry),
      'the dragged terminal panel takes the left half of the layout area',
    );
    assert.deepEqual(await trayPanelIds(), []);
    assert.deepEqual(await runOf(evaluate, resident.panelId), resident.run, 'placing the terminal kept its shell');
    await evaluate(
      `window.workbench.sendInput(${JSON.stringify(resident.run.id)}, ${JSON.stringify(firstShellInput)})`,
    );
    await until(
      () => evaluate(`${rowsExpression(resident.panelId)}.includes(${JSON.stringify(`INPUT:${firstShellInput}`)})`),
      'the resident terminal panel shows output from its first shell',
    );

    const toExit = await addReadyTerminal();
    await evaluate(`window.workbench.sendInput(${JSON.stringify(toExit.run.id)}, 'exit')`);
    await until(async () => (await trayPanelIds()).length === 0, 'the terminal panel whose shell exited left the tray');
    await until(() => ended(toExit.run.pid), 'the exited shell is gone');

    const toClose = await addReadyTerminal();
    await evaluate(`window.workbench.sendInput(${JSON.stringify(toClose.run.id)}, 'child')`);
    await until(
      () => evaluate(`/CHILD:\\d+/.test(${runOutputExpression(toClose.run.id)})`),
      'the shell of the closing terminal panel started a command',
    );
    const commandPid = Number(await evaluate(`${runOutputExpression(toClose.run.id)}.match(/CHILD:(\\d+)/)[1]`));
    await evaluate(`document.querySelector('[data-tray-panel-id="${toClose.panelId}"]').click()`);
    await until(
      () => evaluate(`!!document.querySelector(${closeButton(toClose.panelId)})`),
      'the expanded terminal panel shows its close button',
    );
    await evaluate(`document.querySelector(${closeButton(toClose.panelId)}).click()`);
    await until(async () => (await trayPanelIds()).length === 0, 'the closed terminal panel left the tray');
    await until(() => ended(toClose.run.pid), 'closing the terminal panel ended its shell');
    await until(() => ended(commandPid), 'closing the terminal panel ended the command its shell started');

    const { settings } = await evaluate('window.workbench.fetchSnapshot()');
    const agentsWithMissingShell = { ...settings.launchCommands, terminal: { command: '/no-such-shell', args: [] } };
    assert.equal(
      (await evaluate(`window.workbench.saveSettings(${JSON.stringify({ launchCommands: agentsWithMissingShell })})`))
        .ok,
      true,
    );
    const panelIds = async () => panelViews({ projects: [await fetchFirstProject(evaluate)] }).map(panel => panel.id);
    const panelIdsBeforeFailedAdd = await panelIds();
    await click(t('addPanel'));
    await until(
      () => evaluate('!!document.querySelector("dialog.panel-type-picker[open]")'),
      'panel type picker opened',
    );
    await evaluate(choosePanelTypeExpression('terminal'));
    await until(
      () =>
        evaluate(
          `document.querySelector('dialog.panel-type-picker [role=alert]')?.textContent === ${JSON.stringify(t('launchFailed'))}`,
        ),
      'the panel type picker shows the launch failure',
    );
    assert.deepEqual(await panelIds(), panelIdsBeforeFailedAdd, 'the failed terminal addition was withdrawn');
    await click(t('closePanelTypePicker'));
    await until(
      () => evaluate('!document.querySelector("dialog.panel-type-picker[open]")'),
      'panel type picker closed',
    );
    assert.equal(
      (await evaluate(`window.workbench.saveSettings(${JSON.stringify({ launchCommands: settings.launchCommands })})`))
        .ok,
      true,
    );

    await writeFile(
      `${directory}/terminal-lifecycle.json`,
      JSON.stringify({ panelId: resident.panelId, pid: resident.run.pid, expectedGeometry }),
    );
    console.log(
      'A terminal panel dragged from the tray became resident; a terminal whose shell exited left the tray; closing a terminal ended its shell and command; a terminal with a missing command was withdrawn with the launch failure shown.',
    );
  },
  async reopen(context) {
    const { evaluate, until, directory } = context;
    const { geometry } = dragging(context);
    const saved = JSON.parse(await readFile(`${directory}/terminal-lifecycle.json`, 'utf8'));
    await until(
      async () => (await runOf(evaluate, saved.panelId))?.state === 'running',
      'the resident terminal panel reopened with a running shell',
    );
    const run = await runOf(evaluate, saved.panelId);
    assert.notEqual(run.pid, saved.pid, 'the reopened terminal runs a new shell');
    await until(
      () => evaluate(`${rowsExpression(saved.panelId)}.includes(${JSON.stringify(`READY:${run.pid}`)})`),
      'the reopened terminal panel shows its new shell',
    );
    assert.ok(
      !(await evaluate(`${rowsExpression(saved.panelId)}.includes(${JSON.stringify(firstShellInput)})`)),
      'the reopened terminal panel holds no output from the old shell',
    );
    await until(
      () => placedAt(geometry, saved.expectedGeometry),
      'the reopened terminal panel keeps its place in the layout',
    );
    console.log('The resident terminal panel reopened in its place with a new shell and none of the old output.');
  },
};
