const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { showing } = require('./support/panel-views.cjs');
const { panelCounts } = require('./support/panel-types.cjs');

module.exports = {
  async run({ window, evaluate, until, click, directory }) {
    const command = { command: process.env.VIBEBRIDGE_TEST_NODE, args: [resolve('tests/fixtures/claude-cli.cjs')] };
    const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
    await evaluate(
      `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, claude: command } })})`,
    );
    const created = await evaluate(
      `window.workbench.createProject(${JSON.stringify({
        name: 'Claude hook panels',
        directory,
        panelCount: 2,
        panelCountsByType: panelCounts({ claude: 2 }),
      })})`,
    );
    const project = created.project.id;
    await click(created.project.name);
    const runs = created.launches.map(({ run, panelId }) => ({ ...run, panelId }));
    const check = require('./support/status-display.cjs')({ evaluate, until });
    async function emit(run, payload) {
      await evaluate(
        `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(JSON.stringify({ id: payload.hook_event_name, payload }) + '\n')})`,
      );
    }
    for (const run of runs) await check(run, 'ready');
    await emit(runs[0], { hook_event_name: 'UserPromptSubmit' });
    await check(runs[0], 'busy');
    await check(runs[1], 'ready');
    await emit(runs[0], { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'question' });
    await check(runs[0], 'needs-input');
    const snapshot = await evaluate('window.workbench.fetchSnapshot()');
    assert.deepEqual(showing(snapshot, project, 'needs-input'), [[runs[0].panelId, runs[0].id]]);
    await emit(runs[1], { hook_event_name: 'Stop' });
    await check(runs[1], 'done');
    await check(runs[0], 'needs-input');
    await emit(runs[0], { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'question' });
    await check(runs[0], 'busy');
    await emit(runs[0], { hook_event_name: 'StopFailure' });
    await check(runs[0], 'error');
    await evaluate(`document.querySelector('[data-panel-id="${runs[0].panelId}"] .xterm-helper-textarea').focus()`);
    for (const character of JSON.stringify({ id: 'keyboard', payload: { hook_event_name: 'UserPromptSubmit' } })) {
      window.webContents.sendInputEvent({ type: 'char', keyCode: character });
    }
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await check(runs[0], 'busy');
    await check(runs[1], 'done');
    console.log(
      'Claude native hooks preserve terminal input and matching panel, navigation and Workbench membership across isolated runs.',
    );
  },
};
