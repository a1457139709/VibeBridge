import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { RunSupervision } from '../../app/main/runs/run-supervision';
import { FakeTerminal } from './fake-terminal';
import type { LaunchCommand, Panel, Project, WorkbenchEvent } from '#shared/model';
import type { Run } from '#shared/run';
import { testDirectory } from './directory';
import { ignoreCleanupFailure } from '#shared/caught-error';

export async function runSupervisionFixture(context: TestContext) {
  const directory = await testDirectory(context, 'run-supervision');
  const exited: Run[] = [],
    errors: string[] = [],
    emitted: WorkbenchEvent[] = [];
  let changes = 0;
  let onShutdown = async () => {};
  let terminal!: FakeTerminal;
  const supervision = new RunSupervision(
    directory,
    {
      onRunsChanged: () => {
        changes++;
      },
      onTerminalEvent: event => emitted.push(event),
      onFailure: message => errors.push(message),
      onRunExited: run => exited.push(run),
    },
    {
      createTerminal: (onEvent, onFailure) => (terminal = new FakeTerminal(onEvent, onFailure, () => onShutdown())),
    },
  );
  context.after(() => ignoreCleanupFailure(supervision.shutdown()));
  const project: Project = {
    id: 'project',
    name: 'Project',
    directory,
    residentPanels: [
      { id: 'one', type: 'codex' },
      { id: 'two', type: 'codex' },
    ],
    layout: null,
  };
  const command: LaunchCommand = { command: 'agent', args: [] };
  const credentials = new Map<string, { url: string; runId: string; agent: string; token: string }>();
  const f = {
    supervision,
    terminal,
    project,
    exited,
    errors,
    emitted,
    changes: () => changes,
    onShutdown: (action: () => Promise<void>) => {
      onShutdown = action;
    },
    async start(panel: Panel = project.residentPanels[0], launchCommand = command) {
      const launch = await supervision.startRun(project, panel, launchCommand);
      const statusContext = terminal.starts.find(start => start.id === launch.run.id)?.extraEnvironment
        .VIBEBRIDGE_STATUS_CONTEXT;
      if (statusContext) credentials.set(launch.run.id, JSON.parse(statusContext));
      return launch;
    },
    enter: (runId: string, session: string) =>
      f.report(runId, { hook_event_name: 'SessionStart', source: 'resume', session_id: session }),
    runs: () => project.residentPanels.flatMap(panel => supervision.toPanelView(panel).run ?? []),
    run: (id: string) =>
      project.residentPanels.map(panel => supervision.toPanelView(panel).run).find(run => run?.id === id),
    async report(runId: string, payload: Record<string, unknown> = {}) {
      const context = credentials.get(runId);
      assert.ok(context, `run ${runId} has no status context`);
      const response = await fetch(context.url, { method: 'POST', body: JSON.stringify({ ...context, payload }) });
      await response.text();
      return response.status;
    },
  };
  return f;
}
