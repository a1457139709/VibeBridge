const { mkdir } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { panelCounts } = require('./support/panel-types.cjs');
const { startCollectingRunOutput, runOutputExpression } = require('./support/run-output.cjs');

module.exports = {
  async run({ evaluate, until, click, directory }) {
    const fixture = resolve('tests/fixtures/copilot-cli.cjs');
    const launchWith = async args => {
      const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
      const command = { command: process.env.VIBEBRIDGE_TEST_NODE, args: [fixture, ...args] };
      await evaluate(
        `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, copilot: command } })})`,
      );
    };
    const createProject = (name, location) =>
      evaluate(
        `window.workbench.createProject(${JSON.stringify({ name, directory: location, panelCount: 1, panelCountsByType: panelCounts({ copilot: 1 }) })})`,
      );
    await startCollectingRunOutput(evaluate);
    const check = require('./support/status-display.cjs')({ evaluate, until });
    let sequence = 0;
    async function send(run, message) {
      await evaluate(
        `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(JSON.stringify({ id: ++sequence, ...message }) + '\n')})`,
      );
    }
    const titleOf = run =>
      evaluate(
        `window.workbench.fetchSnapshot().then(snapshot => snapshot.projects.flatMap(project => [...project.residentPanels, ...project.ephemeralPanels]).find(panel => panel.run?.id === ${JSON.stringify(run.id)})?.run.title)`,
      );

    await launchWith([]);
    const reported = await createProject('Copilot hook panels', directory);
    await click(reported.project.name);
    const [{ run }] = reported.launches;
    await check(run, 'error');
    await send(run, { hook: 'sessionStart', payload: { source: 'new', initialPrompt: 'Fix the parser' } });
    await check(run, 'ready');
    await send(run, { prompt: 'Fix the parser' });
    await check(run, 'busy');
    await until(async () => (await titleOf(run)) === 'Fix the parser', 'the Copilot session title is shown');
    await send(run, {
      hook: 'notification',
      payload: {
        message: 'Run command: touch a.txt',
        title: 'Permission needed',
        notification_type: 'permission_prompt',
      },
    });
    await check(run, 'needs-input');
    await send(run, { hook: 'postToolUse', payload: { toolCallId: 'call', toolName: 'bash' } });
    await check(run, 'busy');
    await send(run, { hook: 'agentStop', payload: { stopReason: 'end_turn' } });
    await check(run, 'done');
    await send(run, { hook: 'userPromptSubmitted', subAgent: 'explore', payload: { prompt: 'Explore the parser' } });
    await send(run, { hook: 'postToolUse', subAgent: 'explore', payload: { toolCallId: 'call', toolName: 'view' } });
    await until(
      () => evaluate(`${runOutputExpression(run.id)}.includes(${JSON.stringify(`ACK:${sequence}`)})`),
      'the Copilot sub-agent hooks have been reported',
    );
    await check(run, 'done');
    await send(run, { notification: 'Shell completed' });
    await check(run, 'busy');

    await launchWith(['--disable-all-hooks']);
    const silentDirectory = join(directory, 'without-hooks');
    await mkdir(silentDirectory);
    const silent = await createProject('Copilot without hooks', silentDirectory);
    await click(silent.project.name);
    const [{ run: unreported }] = silent.launches;
    await send(unreported, { prompt: 'Fix the parser', output: 'terminal remains usable' });
    await until(
      () => evaluate(`${runOutputExpression(unreported.id)}.includes(${JSON.stringify(`ACK:${sequence}`)})`),
      'the Copilot terminal answers without hooks',
    );
    await until(
      () => evaluate(`${runOutputExpression(unreported.id)}.includes('terminal remains usable')`),
      'the Copilot terminal stays usable',
    );
    await check(unreported, 'error');
    console.log(
      'Copilot plugin hooks show processing states and the session title, sub-agent hooks leave the panel alone; without hooks the panel shows Error.',
    );
  },
};
