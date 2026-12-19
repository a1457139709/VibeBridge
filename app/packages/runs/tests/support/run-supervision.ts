import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { RunSupervision, type SupervisionDependencies } from '../../main';
import { FakeTerminal } from './fake-terminal';
import { statusAdapters } from '../../../agent-status/main';
import type { Run, RunEvent } from '../../contract';
import { PanelType, type LaunchCommand } from '../../../panel-types/contract';
import { cleanUpAfterFailure } from '../../../kit/caught-error';

export interface Panel {
  id: string;
  type: PanelType;
}

async function createTestDirectory(context: TestContext) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', 'run-supervision-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export async function runSupervisionFixture(
  context: TestContext,
  adapters: SupervisionDependencies['statusAdapters'] = statusAdapters,
  dataSubdirectory = '',
) {
  const directory = await createTestDirectory(context);
  const exited: Run[] = [],
    errors: string[] = [],
    emitted: RunEvent[] = [];
  let changes = 0;
  let onShutdown = async () => {};
  let terminal!: FakeTerminal;
  const supervision = new RunSupervision(
    join(directory, dataSubdirectory),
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
      statusAdapters: adapters,
    },
  );
  context.after(() => cleanUpAfterFailure(supervision.shutdown()));
  const residentPanels: Panel[] = [
    { id: 'one', type: PanelType.codex },
    { id: 'two', type: PanelType.codex },
  ];
  const project = { id: 'project', directory, residentPanels };
  const command = { command: 'agent', args: [] };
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
    async start(panel: Panel = project.residentPanels[0], launchCommand: LaunchCommand = command) {
      const launch = await supervision.start(project, panel, launchCommand);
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
