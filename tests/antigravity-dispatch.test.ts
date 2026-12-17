import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { installAntigravityPlugin } from '../scripts/antigravity-plugin.mjs';
import { ghDouble } from './support/gh-double';
import { bindListed, day, forgeAccount } from './support/bound-workbench';
import { fixture, until } from './support/cli-double';
import { firstCapture } from './support/expected';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';

const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const invocation = '/implement https://github.com/octo/tools/issues/7';

async function dispatching(context: test.TestContext, configured: string[] = []) {
  await ghDouble(context, {
    ...forgeAccount,
    issues: [{ number: 7, title: 'Issue 7', state: 'OPEN' as const, createdAt: day(7), labels: [] }],
  });
  const plugins = await mkdtemp(resolve("work/antigravity-plugin-'$-"));
  context.after(() => rm(plugins, { recursive: true, force: true }));
  await installAntigravityPlugin({ plugins, electron: process.execPath, reporters: __dirname });
  const f = await fixture('antigravity', ['--plugins', plugins, ...configured]);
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
    dispatchPanel: { kind: 'existing'; panelId: string } | { kind: 'new'; panelType: 'antigravity' },
    invert = false,
  ) =>
    f.workbench.dispatch(project.id, {
      issue: { number: 7, title: 'Issue 7' },
      workflowId: 'matt',
      commandId: 'implement',
      dispatchPanel,
      invertMethod: invert,
    });
  return { ...f, plugins, run, typed, records, dispatch };
}

test('submitting to an existing Antigravity panel that shows Error before its first prompt writes the skill as a slash command and records the conversation the submission starts', async context => {
  const f = await dispatching(context);
  try {
    assert.equal(f.state(f.run.id), 'error');
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId });
    assert.equal(await f.typed(f.run.id), `${paste(invocation)}\r`);
    await until(() => f.records()[0]?.sessionId === `conversation-${f.run.pid}`);
    assert.deepEqual(
      f.records().map(record => [record.panelType, record.skill]),
      [['antigravity', 'implement']],
    );
  } finally {
    await f.close();
  }
});

test('filling an existing Antigravity panel pastes the skill as a slash command without submitting it, and records the conversation it shows', async context => {
  const f = await dispatching(context);
  try {
    await f.send(f.run.id, undefined, { prompt: 'Fix the parser' });
    await f.dispatch({ kind: 'existing', panelId: f.run.panelId }, true);
    assert.equal(await f.typed(f.run.id), paste(invocation));
    await until(() => f.records()[0]?.sessionId === `conversation-${f.run.pid}`);
  } finally {
    await f.close();
  }
});

test('filling a new Antigravity panel, a dispatch method Antigravity does not declare for a new panel, is refused with the reason and adds no panel and no record', async context => {
  const f = await dispatching(context);
  try {
    await assert.rejects(f.dispatch({ kind: 'new', panelType: 'antigravity' }, true), {
      message: encodeMessage('dispatchMethodUnsupported', {
        panelType: 'Antigravity',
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
    ['--model', 'gemini-3', '--', 'after'],
    ['--model', 'gemini-3'],
    ['--', 'after'],
  ],
] as const) {
  test(`submitting to a new Antigravity panel configured with ${JSON.stringify(configured)} passes the skill as its -i option, before any --, and records the conversation it starts`, async context => {
    const f = await dispatching(context, [...configured]);
    try {
      const { panelId } = await f.dispatch({ kind: 'new', panelType: 'antigravity' });
      const run = f.workbench.buildSnapshot().projects[0].ephemeralPanels.find(item => item.id === panelId)?.run;
      assert.ok(run, 'the new panel is in the tray with a run');
      await until(() => f.output(run.id).includes('CLI-DOUBLE-READY'));
      assert.equal(JSON.parse(firstCapture(f.output(run.id), /INSTRUCTION:([^\r\n]+)/)), invocation);
      await f.send(run.id, undefined, { arguments: true });
      const launched: string[] = JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/));
      assert.deepEqual(launched, ['--plugins', f.plugins, ...before, '-i', invocation, ...after]);
      await until(() => f.records()[0]?.sessionId === `conversation-${run.pid}`);
    } finally {
      await f.close();
    }
  });
}

test('the Antigravity double accepts an instruction given as its -i option and, like Antigravity, refuses one given as a positional argument', () => {
  const double = resolve('tests/fixtures/antigravity-cli.cjs');
  const plugins = join(resolve('work'), 'no-antigravity-plugins');
  const optioned = spawnSync(process.execPath, [double, '--plugins', plugins, '-i', invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(optioned.status, 0);
  assert.equal(JSON.parse(firstCapture(optioned.stdout, /INSTRUCTION:([^\r\n]+)/)), invocation);
  const positional = spawnSync(process.execPath, [double, '--plugins', plugins, invocation], {
    input: '',
    encoding: 'utf8',
  });
  assert.equal(positional.status, 1);
  assert.ok(!positional.stdout.includes('CLI-DOUBLE-READY'));
});
