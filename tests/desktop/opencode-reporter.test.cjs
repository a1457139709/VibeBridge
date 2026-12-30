const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { showing } = require('./support/panel-views.cjs');
const { panelCounts } = require('./support/panel-types.cjs');

module.exports = {
  async run({ evaluate, until, click, directory }) {
    const command = { command: process.env.VIBEBRIDGE_TEST_NODE, args: [resolve('tests/fixtures/opencode-cli.cjs')] };
    const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
    await evaluate(
      `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, opencode: command } })})`,
    );
    const created = await evaluate(
      `window.workbench.createProject(${JSON.stringify({
        name: 'OpenCode plugin panels',
        directory,
        panelCount: 2,
        panelCountsByType: panelCounts({ opencode: 2 }),
      })})`,
    );
    await click(created.project.name);
    const runs = created.launches.map(({ run, panelId }) => ({ ...run, panelId }));
    const check = require('./support/status-display.cjs')({ evaluate, until });
    let sequence = 0;
    async function send(run, message) {
      await evaluate(
        `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(JSON.stringify({ id: ++sequence, ...message }) + '\n')})`,
      );
    }
    const execution = (type, fields = {}) => ({
      payload: { type: `session.execution.${type}`, data: { sessionID: 'ses_root', ...fields } },
    });
    const titleOf = run =>
      evaluate(
        `window.workbench.fetchSnapshot().then(snapshot => snapshot.projects.flatMap(project => [...project.residentPanels, ...project.ephemeralPanels]).find(panel => panel.run?.id === ${JSON.stringify(run.id)})?.run.title)`,
      );
    for (const run of runs) await check(run, 'ready');
    await send(runs[0], { session: { id: 'ses_root', title: 'Fix the parser' } });
    await send(runs[0], { route: { type: 'session', sessionID: 'ses_root' } });
    await until(async () => (await titleOf(runs[0])) === 'Fix the parser', 'the OpenCode session title is shown');
    await send(runs[0], execution('started'));
    await check(runs[0], 'busy');
    await check(runs[1], 'ready');
    await send(runs[0], {
      payload: {
        type: 'permission.asked',
        data: { id: 'per_1', sessionID: 'ses_root', action: 'bash', resources: [] },
      },
    });
    await check(runs[0], 'needs-input');
    const snapshot = await evaluate('window.workbench.fetchSnapshot()');
    assert.deepEqual(showing(snapshot, created.project.id, 'needs-input'), [[runs[0].panelId, runs[0].id]]);
    await send(runs[0], {
      payload: { type: 'permission.replied', data: { sessionID: 'ses_root', requestID: 'per_1', reply: 'once' } },
    });
    await check(runs[0], 'busy');
    await send(runs[0], execution('succeeded'));
    await check(runs[0], 'done');
    await check(runs[1], 'ready');
    console.log('OpenCode TUI plugin panels show their processing states and session titles in the desktop app.');
  },
};
