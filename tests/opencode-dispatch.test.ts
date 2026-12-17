import test from 'node:test';
import assert from 'node:assert/strict';
import { ghDouble } from './support/gh-double';
import { bindListed, day, forgeAccount } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { firstCapture } from './support/expected';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const issueUrl = 'https://github.com/octo/tools/issues/7';

async function dispatching(context: test.TestContext, args: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const f = await fixture('opencode', args);
  const {
    project,
    launches: [{ run }],
  } = await f.create();
  await bindListed(f.workbench, project.id, 'octo/tools');
  const typed = async (runId: string) => {
    await f.send(runId, undefined, { typed: true });
    const text: string = JSON.parse(firstCapture(f.output(runId), /TYPED:([^\r\n]*)\r\n(?![\s\S]*TYPED:)/));
    return text;
  };
  const records = () => f.workbench.buildSnapshot().projects[0].dispatches;
  const enterSession = async (runId: string, sessionID: string) => {
    await f.send(runId, undefined, { session: { id: sessionID, title: 'Implement issue 7' } });
    await f.send(runId, undefined, { route: { type: 'session', sessionID } });
    await f.send(runId, { type: 'session.execution.started', data: { sessionID } });
  };
  const dispatch = (
    dispatchPanel: { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'opencode' },
    invert = false,
  ) =>
    f.workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { ...f, run, typed, records, enterSession, dispatch };
}

for (const [method, invert, entered] of [
  ['submitting', false, `${paste(`@implement ${issueUrl}`)}\r`],
  ['filling', true, paste(`@implement ${issueUrl}`)],
] as const) {
  test(`${method} to an existing OpenCode panel writes the skill as an @ mention and records the dispatch on the session it shows`, async context => {
    const f = await dispatching(context);
    try {
      await until(() => f.state(f.run.id) === 'ready');
      await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, invert);
      assert.equal(await f.typed(f.run.id), entered);
      await f.enterSession(f.run.id, 'ses_root');
      await until(() => f.records()[0]?.sessionId === 'ses_root');
      assert.deepEqual(
        f.records().map(record => [record.panelType, record.skill, record.sessionId]),
        [['opencode', 'implement', 'ses_root']],
      );
    } finally {
      await f.close();
    }
  });
}

test('filling a new OpenCode panel pastes the skill once its home route reports Ready, and records the first session', async context => {
  const f = await dispatching(context);
  try {
    const { panelId } = await f.dispatch({ kind: 'new', panelType: 'opencode' }, true);
    const panel = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId);
    assert.ok(panel?.run, 'the new panel is in the tray with a run');
    const { run } = panel;
    await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
    await until(() => f.state(run.id) === 'ready');
    await f.send(run.id, undefined, { arguments: true });
    assert.deepEqual(JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/)), []);
    assert.equal(await f.typed(run.id), paste(`@implement ${issueUrl}`));
    assert.equal(f.records()[0]?.sessionId, undefined, 'no session until the user submits');
    await f.enterSession(run.id, 'ses_new');
    await until(() => f.records()[0]?.sessionId === 'ses_new');
  } finally {
    await f.close();
  }
});

for (const [configured, launched] of [
  [[], ['--prompt', `@implement ${issueUrl}`]],
  [
    ['--print-logs', '--', 'after'],
    ['--print-logs', '--prompt', `@implement ${issueUrl}`, '--', 'after'],
  ],
] as const) {
  test(`submitting to a new OpenCode panel configured with ${JSON.stringify(configured)} passes the skill as its --prompt option, before any --, and records the session it starts`, async context => {
    const f = await dispatching(context, [...configured]);
    try {
      const { panelId } = await f.dispatch({ kind: 'new', panelType: 'opencode' });
      const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
      assert.ok(run, 'the new panel is in the tray with a run');
      await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
      await f.send(run.id, undefined, { arguments: true });
      assert.deepEqual(JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/)), launched);
      await f.enterSession(run.id, 'ses_prompted');
      await until(() => f.records()[0]?.sessionId === 'ses_prompted');
    } finally {
      await f.close();
    }
  });
}
