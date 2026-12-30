const { resolve } = require('node:path');
const { panelCounts } = require('./support/panel-types.cjs');
const { statusOf } = require('./support/panel-views.cjs');
const { startCollectingRunOutput, runOutputExpression } = require('./support/run-output.cjs');

const paste = text => `\x1b[200~${text}\x1b[201~`;
const invocation = '@implement https://github.com/octo/desktop/issues/7';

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
    const command = { command: process.env.VIBEBRIDGE_TEST_NODE, args: [resolve('tests/fixtures/opencode-cli.cjs')] };
    const settings = await evaluate('window.workbench.fetchSnapshot().then(snapshot => snapshot.settings)');
    await evaluate(
      `window.workbench.saveSettings(${JSON.stringify({ launchCommands: { ...settings.launchCommands, opencode: command } })})`,
    );
    const created = await evaluate(
      `window.workbench.createProject(${JSON.stringify({
        name: 'OpenCode dispatch',
        directory,
        panelCount: 1,
        panelCountsByType: panelCounts({ opencode: 1 }),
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
    const typedInto = async (run, text) => {
      await send(run, { typed: true });
      await until(
        () =>
          evaluate(`${runOutputExpression(run.id)}.includes(${JSON.stringify(`TYPED:${JSON.stringify(text)}\r\n`)})`),
        `run ${run.id} received ${JSON.stringify(text)}`,
      );
    };
    const enterSession = async (run, sessionID) => {
      await send(run, { session: { id: sessionID, title: 'Implement issue 7' } });
      await send(run, { route: { type: 'session', sessionID } });
      await send(run, { payload: { type: 'session.execution.started', data: { sessionID } } });
    };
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
    await check(existing, 'ready');
    await dispatch({ kind: 'existing', panelId: existingPanelId }, false);
    await typedInto(existing, `${paste(invocation)}\r`);
    await enterSession(existing, 'ses_root');
    await check(existing, 'busy');
    await recordedOn(existingPanelId, 'ses_root');

    const newPanelRun = panelId =>
      evaluate(
        `window.workbench.fetchSnapshot().then(snapshot => snapshot.projects[0].ephemeralPanels.find(panel => panel.id === ${JSON.stringify(panelId)})?.run)`,
      );
    const { panelId } = await dispatch({ kind: 'new', panelType: 'opencode' }, true);
    const fresh = await newPanelRun(panelId);
    await settles(fresh, 'ready');
    await typedInto(fresh, paste(invocation));
    await enterSession(fresh, 'ses_new');
    await settles(fresh, 'busy');
    await recordedOn(panelId, 'ses_new');

    const { panelId: promptedPanelId } = await dispatch({ kind: 'new', panelType: 'opencode' }, false);
    const prompted = await newPanelRun(promptedPanelId);
    await settles(prompted, 'ready');
    await send(prompted, { arguments: true });
    await until(
      () =>
        evaluate(
          `${runOutputExpression(prompted.id)}.includes(${JSON.stringify(`ARGUMENTS:${JSON.stringify(['--prompt', invocation])}\r\n`)})`,
        ),
      `run ${prompted.id} launched with the skill as its --prompt option`,
    );
    await enterSession(prompted, 'ses_prompted');
    await settles(prompted, 'busy');
    await recordedOn(promptedPanelId, 'ses_prompted');
    console.log(
      'OpenCode panels took a dispatched skill as an @ mention, submitted to an existing panel, filled into a new one once Ready, and submitted to a new one as its --prompt option, and recorded each dispatch on its root session.',
    );
  },
};
