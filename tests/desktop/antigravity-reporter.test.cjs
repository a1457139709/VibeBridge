const { mkdir } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { panelCounts } = require('./support/panel-types.cjs');
const { startCollectingRunOutput, runOutputExpression } = require('./support/run-output.cjs');

module.exports = {
  async run({ evaluate, until, click, directory }) {
    const { installAntigravityPlugin } = await import(resolve('scripts/antigravity-plugin.mjs'));
    const plugins = join(directory, 'antigravity-plugins');
    await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: resolve('dist') });
    const fixture = resolve('tests/fixtures/antigravity-cli.cjs');
    const launchWith = async args => {
      const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
      const command = { command: process.env.VIBEBRIDGE_TEST_NODE, args: [fixture, ...args] };
      await evaluate(
        `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, antigravity: command } })})`,
      );
    };
    const createProject = (name, location) =>
      evaluate(
        `window.workbench.createProject(${JSON.stringify({ name, directory: location, panelCount: 1, panelCountsByType: panelCounts({ antigravity: 1 }) })})`,
      );
    await startCollectingRunOutput(evaluate);
    const check = require('./support/status-display.cjs')({ evaluate, until });
    let sequence = 0;
    async function send(run, message) {
      await evaluate(
        `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(JSON.stringify({ id: ++sequence, ...message }) + '\n')})`,
      );
    }
    const answered = (run, text, description) =>
      until(() => evaluate(`${runOutputExpression(run.id)}.includes(${JSON.stringify(text)})`), description);

    await launchWith(['--plugins', plugins]);
    const reported = await createProject('Antigravity hook panels', directory);
    await click(reported.project.name);
    const [{ run }] = reported.launches;
    await check(run, 'error');
    await send(run, { prompt: 'Fix the parser' });
    await check(run, 'busy');
    const question = { id: 'question', name: 'ask_question', args: { question: 'Which parser?' } };
    await send(run, { hook: 'PreToolUse', payload: { stepIdx: 2, toolCall: question } });
    await check(run, 'needs-input');
    await send(run, { hook: 'PostToolUse', payload: { stepIdx: 2, toolCall: question } });
    await check(run, 'busy');
    await send(run, { hook: 'PostToolUse', payload: { toolCall: { id: 'call', name: 'run_command', args: {} } } });
    await send(run, { hook: 'Stop', payload: { fullyIdle: false, terminationReason: 'NO_TOOL_CALL' } });
    await answered(run, `ACK:${sequence}`, 'the Antigravity stop with a background command has been reported');
    await check(run, 'busy');
    await send(run, { hook: 'PreInvocation', payload: { invocationNum: 1, initialNumSteps: 4 } });
    await send(run, { hook: 'Stop', payload: { fullyIdle: true, terminationReason: 'NO_TOOL_CALL' } });
    await check(run, 'done');
    await send(run, { hook: 'PreInvocation', payload: { invocationNum: 2, initialNumSteps: 6 } });
    await check(run, 'busy');
    await send(run, { hook: 'Stop', malformed: true, output: 'reporting failed' });
    await answered(run, 'reporting failed', 'the Antigravity terminal answers after a failed report');
    await check(run, 'error');

    await launchWith(['--plugins', join(directory, 'missing-plugins')]);
    const silentDirectory = join(directory, 'without-plugin');
    await mkdir(silentDirectory);
    const silent = await createProject('Antigravity without plugin', silentDirectory);
    await click(silent.project.name);
    const [{ run: unreported }] = silent.launches;
    await send(unreported, { prompt: 'Fix the parser', output: 'terminal remains usable' });
    await answered(unreported, 'terminal remains usable', 'the Antigravity terminal stays usable without the plugin');
    await check(unreported, 'error');
    console.log(
      'The installed Antigravity plugin shows processing states, a question to the user waits for input, a stop with background work stays busy; a failed report or a missing plugin shows Error.',
    );
  },
};
