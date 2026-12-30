import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { RunSupervision } from '../../app/main/runs/run-supervision';
import { FakeTerminal } from './fake-terminal';
import type { LaunchCommand, WorkbenchEvent } from '#shared/model';
import type { PanelType } from '#shared/panel-types';
import { testDirectory } from './directory';
import { ignoreCleanupFailure } from '#shared/caught-error';

export async function runSupervisionFixture(context: TestContext) {
  const directory = await testDirectory(context, 'run-supervision');
  const exitedRunIds: string[] = [],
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
      onRunExited: runId => exitedRunIds.push(runId),
    },
    {
      createTerminal: (onEvent, onFailure) => (terminal = new FakeTerminal(onEvent, onFailure, () => onShutdown())),
    },
  );
  context.after(() => ignoreCleanupFailure(supervision.shutdown()));
  const runIds: string[] = [];
  const credentials = new Map<string, { url: string; runId: string; agent: string; token: string }>();
  const f = {
    supervision,
    terminal,
    exitedRunIds,
    errors,
    emitted,
    changes: () => changes,
    onShutdown: (action: () => Promise<void>) => {
      onShutdown = action;
    },
    async start(
      panelType: PanelType = 'codex',
      command: LaunchCommand = { command: 'agent', args: [] },
      replacedRunId?: string,
    ) {
      const runId = randomUUID();
      runIds.push(runId);
      const launch = await supervision.startRun({ runId, replacedRunId, panelType, directory, command });
      const statusContext = terminal.starts.find(start => start.id === launch.run.id)?.extraEnvironment
        .VIBEBRIDGE_STATUS_CONTEXT;
      if (statusContext) credentials.set(launch.run.id, JSON.parse(statusContext));
      return launch;
    },
    enter: (runId: string, session: string) =>
      f.report(runId, { hook_event_name: 'SessionStart', source: 'resume', session_id: session }),
    runs: () => runIds.flatMap(runId => supervision.findRunView(runId)?.run ?? []),
    run: (runId: string) => supervision.findRunView(runId)?.run,
    findStatus: (runId: string) => supervision.findRunView(runId)?.status,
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
