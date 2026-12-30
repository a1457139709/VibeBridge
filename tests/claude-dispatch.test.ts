import test from 'node:test';
import assert from 'node:assert/strict';
import { bindListed } from './support/bound-workbench';
import { createFakeForges, listedIssue } from './support/fake-forge';
import { fixture, until } from './support/cli-double';
import { toPastedInput } from './support/pasted-input';
import { firstCapture } from './support/expected';
import { panelCounts } from './support/panel-counts';
import { openFakeTerminalWorkbench } from './support/fake-terminal';
import type { Workbench } from '../app/main/workbench';

const invocation = '/implement https://github.com/octo/tools/issues/7';

async function dispatchToNewPanel(workbench: Workbench, projectId: string, invertMethod: boolean) {
  const { panelId } = await workbench.dispatchIssue(projectId, {
    issue: { number: 7, title: 'Issue 7' },
    workflowId: 'matt',
    commandId: 'implement',
    dispatchPanel: { kind: 'new', panelType: 'claude' },
    invertMethod,
  });
  const run = workbench.buildSnapshot().projects[0].ephemeralPanels.find(panel => panel.id === panelId)?.run;
  assert.ok(run, 'the new panel is in the tray with a run');
  return run;
}

test('submitting to a new Claude Code panel launches it with the skill after the configured arguments', async context => {
  const { forges } = createFakeForges({ issues: [listedIssue(7)] });
  const { directory, workbench, terminal } = await openFakeTerminalWorkbench(context, 'claude-dispatch', { forges });
  const { launchCommands } = workbench.buildSnapshot().settings;
  await workbench.settings.save({
    launchCommands: { ...launchCommands, claude: { command: 'claude', args: ['--configured'] } },
  });
  const { project } = await workbench.createProject({
    name: 'Claude Code dispatch',
    directory,
    panelCount: 1,
    panelCountsByType: panelCounts({ claude: 1 }),
  });
  await bindListed(workbench, project.id, 'octo/tools');
  const run = await dispatchToNewPanel(workbench, project.id, false);
  assert.deepEqual(terminal().commandOf(run.id).args.slice(0, 2), ['--configured', invocation]);
});

test('filling a new Claude Code panel pastes the skill once it reports ready, without pressing Enter', async () => {
  const { forges } = createFakeForges({ issues: [listedIssue(7)] });
  const f = await fixture('claude', ['--raw-input', '--late-session'], { forges });
  try {
    const { project } = await f.create();
    await bindListed(f.workbench, project.id, 'octo/tools');
    const run = await dispatchToNewPanel(f.workbench, project.id, true);
    await until(
      () => f.output(run.id).includes('CLI-DOUBLE-READY'),
      () => f.output(run.id),
    );
    await f.send(run.id, undefined, { arguments: true });
    const args: string[] = JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/));
    assert.deepEqual(args.slice(0, 2), ['--raw-input', '--late-session'], 'the configured arguments only');
    assert.ok(!args.some(arg => arg.includes('/implement')));
    await f.send(run.id, { hook_event_name: 'SessionStart', source: 'startup' });
    await f.send(run.id, undefined, { typed: true });
    const typed: string = JSON.parse(firstCapture(f.output(run.id), /TYPED:([^\r\n]*)\r\n(?![\s\S]*TYPED:)/));
    assert.equal(typed, `[SessionStart]${toPastedInput(invocation)}`);
  } finally {
    await f.close();
  }
});
