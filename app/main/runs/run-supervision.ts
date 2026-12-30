import { encodeMessage, toNestedMessage } from '#shared/messages';
import {
  isLiveRun,
  RunState,
  type InputAcceptance,
  type LaunchCommand,
  type Run,
  type RunLaunch,
  type TerminalEvent,
  type TerminalSize,
  type WorkbenchEvent,
} from '#shared/model';
import { panelTypeDefinitions, type PanelType } from '#shared/panel-types';
import { ProcessingStatus } from '#packages/agent-status/index';
import type { ProcessingState } from '#packages/agent-status/processing-state';
import type { TerminalClient } from './terminal-client';
import { toErrorMessage } from '#shared/caught-error';

export type Terminal = Pick<
  TerminalClient,
  'startRun' | 'checkCommand' | 'sendInput' | 'resizeRun' | 'stopRun' | 'acknowledgeOutput' | 'shutdown'
>;
export type TerminalFactory = (
  onEvent: (event: TerminalEvent) => void,
  onFailure: (message: string, hostStopped?: boolean) => void,
) => Terminal;

interface SupervisionDependencies {
  createTerminal: TerminalFactory;
}

interface RunRequest {
  runId: string;
  replacedRunId: string | undefined;
  panelType: PanelType;
  directory: string;
  command: LaunchCommand;
}

interface SupervisedRun {
  panelType: PanelType;
  replacedRunId: string | undefined;
  run?: Run;
}

export interface RunView {
  run: Run;
  status?: ProcessingState;
}

export type StopFailure =
  | { kind: 'hostStopped'; reason: string }
  | { kind: 'runNotStopped'; runId: string; reason: string };

export interface SupervisionCallbacks {
  onRunsChanged(): void;
  onTerminalEvent(event: WorkbenchEvent): void;
  onFailure(message: string): void;
  onRunExited(runId: string): void;
}

export class RunSupervision {
  private supervisedRunsById = new Map<string, SupervisedRun>();
  private processingStatus: ProcessingStatus;
  private terminal: Terminal;
  private controlledStopRunIds = new Set<string>();
  private terminalFailure?: string;
  constructor(
    dataDirectory: string,
    private callbacks: SupervisionCallbacks,
    { createTerminal }: SupervisionDependencies,
  ) {
    this.processingStatus = new ProcessingStatus(() => callbacks.onRunsChanged(), dataDirectory);
    this.terminal = createTerminal(
      event => this.acceptTerminalEvent(event),
      (message, stopped) => {
        if (stopped) {
          this.terminalFailure = message;
          for (const { run } of this.supervisedRunsById.values())
            if (run && isLiveRun(run)) {
              run.state = RunState.stopped;
              this.processingStatus.stopObservingRun(run.id);
            }
          callbacks.onRunsChanged();
        }
        callbacks.onFailure(message);
      },
    );
  }
  private findRun(runId: string): Run | undefined {
    return this.supervisedRunsById.get(runId)?.run;
  }
  findRunView(runId: string): RunView | undefined {
    const run = this.findRun(runId);
    if (!run) return undefined;
    const status = run.state === RunState.running ? this.processingStatus.findProcessingState(runId) : undefined;
    return status ? { run, status } : { run };
  }
  findRunOnSession(sessionId: string): Run | undefined {
    return [...this.supervisedRunsById.values()].find(
      ({ run }) => run && isLiveRun(run) && this.processingStatus.findSessionId(run.id) === sessionId,
    )?.run;
  }
  findSessionId(runId: string) {
    return this.processingStatus.findSessionId(runId);
  }
  async waitForFirstSession(runId: string): Promise<string | undefined> {
    return isLiveRun(this.findRun(runId)) ? this.processingStatus.waitForFirstSession(runId) : undefined;
  }
  sendInputOnFirstReadyReport(runId: string, input: string): InputAcceptance {
    const firstReadyReportPromise = isLiveRun(this.findRun(runId))
      ? this.processingStatus.waitForFirstReadyReport(runId)
      : undefined;
    if (!firstReadyReportPromise) return { kind: 'refused' };
    const sendInputIfReady = async () => {
      if (await firstReadyReportPromise) await this.sendInput(runId, input);
    };
    return { kind: 'accepted', completionPromise: sendInputIfReady() };
  }
  private acceptTerminalEvent(event: TerminalEvent) {
    const supervisedRun = this.supervisedRunsById.get(event.kind === 'started' ? event.run.id : event.runId);
    if (!supervisedRun) return;
    if (event.kind === 'started') {
      if (!isLiveRun(event.run)) this.processingStatus.stopObservingRun(event.run.id);
      supervisedRun.run = event.run;
      if (supervisedRun.replacedRunId) this.discardRuns([supervisedRun.replacedRunId]);
      this.callbacks.onRunsChanged();
    } else {
      const { run, panelType } = supervisedRun;
      if (run?.state !== RunState.running) return;
      if (event.kind === 'stopping') {
        this.processingStatus.stopAcceptingReports(run.id);
        return;
      }
      if (event.kind === 'title') {
        const title = panelTypeDefinitions[panelType].parseTitle(event.title);
        if (title === run.title) return;
        if (title) run.title = title;
        else delete run.title;
        this.callbacks.onRunsChanged();
        return;
      }
      if (event.kind === 'exit') {
        this.processingStatus.stopObservingRun(run.id);
        if (this.controlledStopRunIds.delete(run.id)) run.state = RunState.stopped;
        else {
          delete supervisedRun.run;
          this.callbacks.onRunExited(run.id);
        }
        this.callbacks.onRunsChanged();
      }
    }
    this.callbacks.onTerminalEvent(event);
  }
  async startRun({ runId, replacedRunId, panelType, directory, command }: RunRequest): Promise<RunLaunch> {
    this.supervisedRunsById.set(runId, { panelType, replacedRunId });
    try {
      const launch = await this.processingStatus.observeRunAndPrepareLaunch(runId, { panelType, command, directory });
      const run = await this.terminal.startRun({ id: runId, directory, ...launch });
      return { outcome: run.state === RunState.failed ? 'failed' : 'started', run };
    } catch (error) {
      const observedRun = this.findRun(runId);
      const run = observedRun ?? { id: runId, state: this.terminalFailure ? RunState.stopped : RunState.starting };
      if (!observedRun) this.acceptTerminalEvent({ kind: 'started', run });
      return {
        outcome: 'unconfirmed',
        run: structuredClone(run),
        reason: encodeMessage('launchUnconfirmed', { reason: toNestedMessage(toErrorMessage(error)) }),
      };
    }
  }
  async stopRuns(runIds: string[]): Promise<StopFailure[]> {
    if (this.terminalFailure && runIds.some(runId => this.findRun(runId)))
      return [{ kind: 'hostStopped', reason: this.terminalFailure }];
    const failures: StopFailure[] = [];
    for (const runId of runIds.filter(runId => isLiveRun(this.findRun(runId)))) {
      this.controlledStopRunIds.add(runId);
      try {
        await this.terminal.stopRun(runId);
      } catch (error) {
        failures.push({ kind: 'runNotStopped', runId, reason: toErrorMessage(error) });
      }
    }
    return failures;
  }
  async stopRun(runId: string) {
    if (!isLiveRun(this.findRun(runId))) return;
    this.controlledStopRunIds.add(runId);
    try {
      await this.terminal.stopRun(runId);
    } catch (error) {
      this.controlledStopRunIds.delete(runId);
      throw error;
    }
  }
  discardRuns(runIds: string[]) {
    for (const runId of runIds) {
      this.supervisedRunsById.delete(runId);
      this.processingStatus.stopObservingRun(runId);
    }
  }
  sendInput(runId: string, input: string) {
    return this.terminal.sendInput(runId, input);
  }
  resizeRun(runId: string, size: TerminalSize) {
    return this.terminal.resizeRun(runId, size);
  }
  acknowledgeOutput(runId: string, characterCount: number) {
    this.terminal.acknowledgeOutput(runId, characterCount);
  }
  checkCommand(command: string) {
    return this.terminal.checkCommand(command);
  }
  async shutdown() {
    let error: unknown;
    try {
      await this.terminal.shutdown();
    } catch (failure) {
      error = failure;
    }
    try {
      await this.processingStatus.close();
    } catch (failure) {
      error ??= failure;
    }
    if (error) throw error;
  }
}
