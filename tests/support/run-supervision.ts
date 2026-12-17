import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { encodeMessage } from '../../app/shared/messages';
import { RunSupervision, type SupervisionDependencies, type Terminal } from '../../app/main/runs/run-supervision';
import { statusAdapters } from '../../app/main/agent-status/status-adapters';
import type { CommandCheck, Panel, Project, Run, TerminalEvent, WorkbenchEvent } from '../../app/shared/model';
import { testDirectory } from './directory';
import { cleanUpAfterFailure } from '../../app/shared/caught-error';

type Start = Parameters<Terminal['start']>[0];

class FakeTerminal implements Terminal {
  starts: Start[] = [];
  answer: 'running' | 'failed' | 'none' = 'running';
  private failure?: Error;
  constructor(
    private onEvent: (event: TerminalEvent) => void,
    private onFailure: (message: string, stopped?: boolean) => void,
    private onShutdown: () => Promise<void>,
  ) {}
  event(event: TerminalEvent) {
    this.onEvent(event);
  }
  crash(reason: string) {
    this.failure = new Error(reason);
    this.onFailure(reason, true);
  }
  private check() {
    if (this.failure) throw this.failure;
  }
  async start(value: Start): Promise<Run> {
    this.check();
    this.starts.push(value);
    if (this.answer === 'none') throw new Error(encodeMessage('terminalTimeout'));
    const run: Run = {
      id: value.id,
      panelId: value.panelId,
      projectId: value.projectId,
      state: this.answer,
      pid: this.answer === 'running' ? 1 : undefined,
    };
    this.event({ kind: 'started', run });
    return run;
  }
  async stop(runId: string) {
    this.check();
    this.event({ kind: 'stopping', runId });
    this.event({ kind: 'exit', runId });
  }
  async sendInput() {
    this.check();
  }
  async resize() {
    this.check();
  }
  acknowledgeOutput() {}
  async checkCommand(): Promise<CommandCheck> {
    return { available: true, path: '/bin/agent' };
  }
  async shutdown() {
    await this.onShutdown();
  }
}

export async function runSupervisionFixture(
  context: TestContext,
  adapters: SupervisionDependencies['statusAdapters'] = statusAdapters,
) {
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
      statusAdapters: adapters,
    },
  );
  context.after(() => cleanUpAfterFailure(supervision.shutdown()));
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
    async start(panel: Panel = project.residentPanels[0]) {
      const launch = await supervision.start(project, panel, command);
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
