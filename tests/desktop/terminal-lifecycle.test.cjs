const assert = require('node:assert/strict');
const { readFile, writeFile } = require('node:fs/promises');
const { panelViews } = require('./support/panel-views.cjs');
const dragging = require('./support/dragging.cjs');
const { t, named } = require('./support/localization.cjs');
const { choosePanelType } = require('./support/panel-types.cjs');
const { subscribeRunOutput, runOutputExpression } = require('./support/run-output.cjs');

const oldShellInput = 'old-shell-input';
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
const project = async evaluate => (await evaluate('window.workbench.fetchSnapshot()')).projects[0];
const runOf = async (evaluate, panelId) =>
  panelViews({ projects: [await project(evaluate)] }).find(panel => panel.id === panelId)?.run;
const placedAt = async (geometry, layoutGeometry) =>
  JSON.stringify(await geometry(Object.keys(layoutGeometry))) === JSON.stringify(layoutGeometry);

module.exports = {
  async run(context) {
    const { evaluate, until, click, directory } = context;
    const { rect, geometry, press, hover, release } = dragging(context);
    await subscribeRunOutput(evaluate);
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
    const tray = async () => (await project(evaluate)).ephemeralPanels.map(panel => panel.id);
    const addTerminal = async () => {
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

    const resident = await addTerminal();
    const target = await rect(`[data-panel-id="${agent}"]`);
    const point = { x: Math.round(target.left + target.width * 0.1), y: Math.round(target.top + target.height / 2) };
    await press(`[data-tray-panel-id="${resident.panelId}"]`);
    await hover(point, t('splitPreview', { panelType: 'Terminal', side: t('sideLeft'), target: 'Codex' }));
    release(point);
    const layoutGeometry = { [resident.panelId]: [0, 0, 0.5, 1], [agent]: [0.5, 0, 0.5, 1] };
    await until(
      () => placedAt(geometry, layoutGeometry),
      'the dragged terminal panel takes the left half of the layout area',
    );
    assert.deepEqual(await tray(), []);
    assert.deepEqual(await runOf(evaluate, resident.panelId), resident.run, 'placing the terminal kept its shell');
    await evaluate(`window.workbench.sendInput(${JSON.stringify(resident.run.id)}, ${JSON.stringify(oldShellInput)})`);
    await until(
      () => evaluate(`${rowsExpression(resident.panelId)}.includes(${JSON.stringify(`INPUT:${oldShellInput}`)})`),
      'the resident terminal panel shows output from its first shell',
    );

    const exiting = await addTerminal();
    await evaluate(`window.workbench.sendInput(${JSON.stringify(exiting.run.id)}, 'exit')`);
    await until(async () => (await tray()).length === 0, 'the terminal panel whose shell exited left the tray');
    await until(() => ended(exiting.run.pid), 'the exited shell is gone');

    const closing = await addTerminal();
    await evaluate(`window.workbench.sendInput(${JSON.stringify(closing.run.id)}, 'child')`);
    await until(
      () => evaluate(`/CHILD:\\d+/.test(${runOutputExpression(closing.run.id)})`),
      'the shell of the closing terminal panel started a command',
    );
    const commandPid = Number(await evaluate(`${runOutputExpression(closing.run.id)}.match(/CHILD:(\\d+)/)[1]`));
    await evaluate(`document.querySelector('[data-tray-panel-id="${closing.panelId}"]').click()`);
    await until(
      () => evaluate(`!!document.querySelector(${closeButton(closing.panelId)})`),
      'the expanded terminal panel shows its close button',
    );
    await evaluate(`document.querySelector(${closeButton(closing.panelId)}).click()`);
    await until(async () => (await tray()).length === 0, 'the closed terminal panel left the tray');
    await until(() => ended(closing.run.pid), 'closing the terminal panel ended its shell');
    await until(() => ended(commandPid), 'closing the terminal panel ended the command its shell started');

    const { settings } = await evaluate('window.workbench.fetchSnapshot()');
    const terminalCommand = settings.agents.terminal;
    const missing = { ...settings.agents, terminal: { command: '/no-such-shell', args: [] } };
    assert.equal((await evaluate(`window.workbench.saveSettings(${JSON.stringify({ agents: missing })})`)).ok, true);
    const panelIds = async () => panelViews({ projects: [await project(evaluate)] }).map(panel => panel.id);
    const before = await panelIds();
    await click(t('addPanel'));
    await until(() => evaluate('!!document.querySelector("dialog.agent-picker[open]")'), 'agent picker opened');
    await evaluate(choosePanelType('terminal'));
    await until(
      () =>
        evaluate(
          `document.querySelector('dialog.agent-picker [role=alert]')?.textContent === ${JSON.stringify(t('launchFailed'))}`,
        ),
      'the agent picker shows the launch failure',
    );
    assert.deepEqual(await panelIds(), before, 'the failed terminal addition was withdrawn');
    await click(t('closeAgentPicker'));
    await until(() => evaluate('!document.querySelector("dialog.agent-picker[open]")'), 'agent picker closed');
    const restored = { ...settings.agents, terminal: terminalCommand };
    assert.equal((await evaluate(`window.workbench.saveSettings(${JSON.stringify({ agents: restored })})`)).ok, true);

    await writeFile(
      `${directory}/terminal-lifecycle.json`,
      JSON.stringify({ panelId: resident.panelId, pid: resident.run.pid, layoutGeometry }),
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
      !(await evaluate(`${rowsExpression(saved.panelId)}.includes(${JSON.stringify(oldShellInput)})`)),
      'the reopened terminal panel holds no output from the old shell',
    );
    await until(
      () => placedAt(geometry, saved.layoutGeometry),
      'the reopened terminal panel keeps its place in the layout',
    );
    console.log('The resident terminal panel reopened in its place with a new shell and none of the old output.');
  },
};
