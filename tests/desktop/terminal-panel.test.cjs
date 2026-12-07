const assert = require('node:assert/strict');
const { realpathSync } = require('node:fs');
const { runsOf } = require('./support/panel-views.cjs');
const { t } = require('./support/localization.cjs');
const { choosePanelTypeExpression } = require('./support/panel-types.cjs');

const shellTitle = 'red@Mac: ~/Project/VibeBridge';

module.exports = {
  async run(suite) {
    const context = await require('./support/terminal-waits.cjs')(suite);
    const { window, evaluate, until, click, directory } = context;
    const created = await require('./support/project.cjs')(context, 'Terminal panel', { Terminal: 1 });
    const [panel] = created.projects[0].residentPanels;
    const [run] = runsOf(created);
    assert.equal(panel.type, 'terminal');
    assert.equal(run.state, 'running');
    const titleSelector = `[data-panel-id="${panel.id}"] .panel-header .session-title`;
    const shownTitle = () => evaluate(`document.querySelector(${JSON.stringify(titleSelector)})?.textContent`);

    await until(() => evaluate('window.output.includes("READY:")'), 'stand-in shell reported READY:');
    assert.equal(await shownTitle(), t('untitled'));
    await evaluate(`window.workbench.sendInput(${JSON.stringify(run.id)}, 'cwd-report')`);
    await until(
      () => evaluate(`window.output.includes(${JSON.stringify(`CWD:${realpathSync(directory)}\r`)})`),
      'stand-in shell reported the project directory as its working directory',
    );

    await evaluate('document.querySelector(".xterm-helper-textarea").focus()');
    window.webContents.sendInputEvent({ type: 'char', keyCode: 'k' });
    await until(
      () => evaluate('document.querySelector(".xterm-rows").textContent.includes("INPUT:k")'),
      'terminal panel echoes typed k',
    );

    await evaluate(
      `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(`title:  ${shellTitle} `)})`,
    );
    await until(async () => (await shownTitle()) === shellTitle, 'panel header shows the trimmed shell title');
    const snapshotRun = runsOf(await evaluate('window.workbench.fetchSnapshot()')).find(({ id }) => id === run.id);
    assert.equal(snapshotRun.title, shellTitle);

    await click(t('addPanel'));
    await until(
      () => evaluate('!!document.querySelector("dialog.panel-type-picker[open]")'),
      'panel type picker opened',
    );
    await evaluate(choosePanelTypeExpression('terminal'));
    await until(async () => {
      const [added] = (await evaluate('window.workbench.fetchSnapshot()')).projects[0].ephemeralPanels;
      return added?.type === 'terminal' && added.run?.state === 'running';
    }, 'a terminal chosen in the panel type picker joined the tray running');
    console.log(
      'A terminal panel from the creation guide started in the project directory, echoed input, and showed the trimmed shell title after an OSC title; a terminal from the picker joined the tray running.',
    );
  },
};
