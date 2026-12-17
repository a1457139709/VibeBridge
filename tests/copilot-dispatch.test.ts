import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { ghDouble } from './support/gh-double';
import { bindListed, day, forgeAccount } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { firstCapture } from './support/expected';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const invocation = '/implement https://github.com/octo/tools/issues/7';

async function dispatching(context: test.TestContext, args: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const f = await fixture('copilot', args);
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
  const dispatch = (
    dispatchPanel: { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'copilot' },
    invert = false,
  ) =>
    f.workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { ...f, run, typed, records, dispatch };
}

test('submitting to an existing Copilot panel that shows Error before its first prompt writes the skill as a slash command and records the session the submission starts', async context => {
  const f = await dispatching(context);
  try {
    assert.equal(f.state(f.run.id), 'error');
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId });
    assert.equal(await f.typed(f.run.id), `${paste(invocation)}\r`);
    await until(() => f.records()[0]?.sessionId === `session-${f.run.pid}`);
    assert.deepEqual(
      f.records().map(record => [record.panelType, record.skill]),
      [['copilot', 'implement']],
    );
  } finally {
    await f.close();
  }
});

test('filling an existing Copilot panel pastes the skill as a slash command without submitting it, and records the session it shows', async context => {
  const f = await dispatching(context);
  try {
    await f.send(f.run.id, undefined, { prompt: 'Fix the parser' });
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, true);
    assert.equal(await f.typed(f.run.id), paste(invocation));
    await until(() => f.records()[0]?.sessionId === `session-${f.run.pid}`);
  } finally {
    await f.close();
  }
});

test('filling a new Copilot panel, a dispatch method Copilot does not declare for a new panel, is refused with the reason and adds no panel and no record', async context => {
  const f = await dispatching(context);
  try {
    await assert.rejects(f.dispatch({ kind: 'new', panelType: 'copilot' }, true), {
      message: encodeMessage('dispatchMethodUnsupported', {
        panelType: 'GitHub Copilot',
        method: toNestedMessage(encodeMessage('methodFill')),
        target: toNestedMessage(encodeMessage('dispatchToNewPanel')),
      }),
    });
    assert.deepEqual(f.workbench.buildSnapshot().projects[0].ephemeralPanels, []);
    assert.deepEqual(f.records(), []);
  } finally {
    await f.close();
  }
});

for (const [configured, before, after] of [
  [[], [], []],
  [
    ['--model', 'gpt-5', '--', 'after'],
    ['--model', 'gpt-5'],
    ['--', 'after'],
  ],
] as const) {
  test(`submitting to a new Copilot panel configured with ${JSON.stringify(configured)} passes the skill as its -i option, before any --, and records the session it starts`, async context => {
    const f = await dispatching(context, [...configured]);
    try {
      const { panelId } = await f.dispatch({ kind: 'new', panelType: 'copilot' });
      const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
      assert.ok(run, 'the new panel is in the tray with a run');
      await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
      assert.equal(JSON.parse(firstCapture(f.output(run.id), /INSTRUCTION:([^\r\n]+)/)), invocation);
      await f.send(run.id, undefined, { arguments: true });
      const launched: string[] = JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/));
      const plugin = launched[launched.indexOf('--plugin-dir') + 1];
      assert.deepEqual(launched, [...before, '-i', invocation, '--plugin-dir', plugin, ...after]);
      await until(() => f.records()[0]?.sessionId === `session-${run.pid}`);
    } finally {
      await f.close();
    }
  });
}

test('the Copilot double, like Copilot, refuses an instruction given as a positional argument', () => {
  const launched = spawnSync(process.execPath, [resolve('tests/fixtures/copilot-cli.cjs'), invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(launched.status, 1);
  assert.ok(!launched.stdout.includes('CLI-DOUBLE-READY'));
});
