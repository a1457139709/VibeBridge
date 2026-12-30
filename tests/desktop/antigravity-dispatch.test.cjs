const { join, resolve } = require('node:path');
const { panelCounts } = require('./support/panel-types.cjs');
const { statusOf } = require('./support/panel-views.cjs');
const { startCollectingRunOutput, runOutputExpression } = require('./support/run-output.cjs');

const paste = text => `\x1b[200~${text}\x1b[201~`;
const invocation = '/implement https://github.com/octo/desktop/issues/7';

module.exports = {
  async run({ evaluate, until, click, directory }) {
    await require('./support/gh-double.cjs')(directory, {
      account: 'octo',
      repositories: ['octo/desktop'],
      issues: [
        {
          number: 7,
          title: 'Dispatched issue',
          state: 'OPEN',
          createdAt: new Date().toISOString(),
          labels: [],
          bodyHTML: '<p>Body</p>',
        },
      ],
    });
    const { installAntigravityPlugin } = await import(resolve('scripts/antigravity-plugin.mjs'));
    const plugins = join(directory, 'antigravity-plugins');
    await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: resolve('dist') });
    const command = {
      command: process.env.VIBEBRIDGE_TEST_NODE,
      args: [resolve('tests/fixtures/antigravity-cli.cjs'), '--plugins', plugins],
    };
    const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
    await evaluate(
      `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, antigravity: command } })})`,
    );
    const created = await evaluate(
      `window.workbench.createProject(${JSON.stringify({
        name: 'Antigravity dispatch',
        directory,
        panelCount: 1,
        panelCountsByType: panelCounts({ antigravity: 1 }),
      })})`,
    );
    const { project } = created;
    await click(project.name);
    await evaluate(`(async () => window.workbench.bindRepository(${JSON.stringify(project.id)},
      (await window.workbench.fetchRepositoryChoices(${JSON.stringify(project.id)}, ${JSON.stringify(project.directory)}))
        .value.repositories.find(item => item.path === 'octo/desktop')))()`);
    await startCollectingRunOutput(evaluate);
    const check = require('./support/status-display.cjs')({ evaluate, until });
    let sequence = 0;
    const send = (run, message) =>
      evaluate(
        `window.workbench.sendInput(${JSON.stringify(run.id)}, ${JSON.stringify(JSON.stringify({ id: ++sequence, ...message }) + '\n')})`,
      );
    const dispatch = (dispatchPanel, invertMethod) =>
      evaluate(`window.workbench.dispatchIssue(${JSON.stringify(project.id)}, {
        issue: { number: 7, title: 'Dispatched issue' }, workflowId: 'matt', commandId: 'implement',
        dispatchPanel: ${JSON.stringify(dispatchPanel)}, invertMethod: ${invertMethod} })`);
    const outputHas = (run, text, description) =>
      until(() => evaluate(`${runOutputExpression(run.id)}.includes(${JSON.stringify(text)})`), description);
    const settles = (run, state) =>
      until(
        async () => statusOf(await evaluate('window.workbench.fetchSnapshot()'), run.id) === state,
        `run ${run.id} is ${state}`,
      );
    const recordedOn = (panelId, sessionId) =>
      until(
        () =>
          evaluate(`window.workbench.fetchSnapshot().then(snapshot => snapshot.projects[0].dispatchRecords
            .some(record => record.location?.panelId === ${JSON.stringify(panelId)} && record.sessionId === ${JSON.stringify(sessionId)}))`),
        `the dispatch to panel ${panelId} is recorded on session ${sessionId}`,
      );

    const [{ run: existing, panelId: existingPanelId }] = created.launches;
    await check(existing, 'error');
    await dispatch({ kind: 'existing', panelId: existingPanelId }, false);
    await send(existing, { typed: true });
    await outputHas(
      existing,
      `TYPED:${JSON.stringify(`${paste(invocation)}\r`)}\r\n`,
      `run ${existing.id} received the submitted skill`,
    );
    await check(existing, 'busy');
    await recordedOn(existingPanelId, `conversation-${existing.pid}`);

    const { panelId } = await dispatch({ kind: 'new', panelType: 'antigravity' }, false);
    const prompted = await evaluate(
      `window.workbench.fetchSnapshot().then(snapshot => snapshot.projects[0].ephemeralPanels.find(panel => panel.id === ${JSON.stringify(panelId)})?.run)`,
    );
    await outputHas(
      prompted,
      `INSTRUCTION:${JSON.stringify(invocation)}\r\n`,
      `run ${prompted.id} took the skill via -i`,
    );
    await settles(prompted, 'busy');
    await recordedOn(panelId, `conversation-${prompted.pid}`);
    console.log(
      'Antigravity panels took a dispatched skill as a slash command, submitted to an existing panel showing Error, and submitted to a new one through -i, and recorded each dispatch on its conversation.',
    );
  },
};
