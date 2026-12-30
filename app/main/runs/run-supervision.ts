import { randomUUID } from 'node:crypto';
import { encodeMessage, toNestedMessage } from '#shared/messages';
import {
  isLiveRun,
  RunState,
  type InputAcceptance,
  type LaunchCommand,
  type LaunchResult,
  type Panel,
  type PanelView,
  type Run,
  type TerminalEvent,
  type TerminalSize,
  type WorkbenchEvent,
} from '#shared/model';
import { panelTypeDefinitions, type PanelType } from '#shared/panel-types';
import { ProcessingStatus } from '#packages/agent-status/index';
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

interface LaunchingProject {
  id: string;
  directory: string;
}

export interface PanelLocation {
  projectId: string;
  panelId: string;
}

export interface SupervisionCallbacks {
  onRunsChanged(): void;
  onTerminalEvent(event: WorkbenchEvent): void;
  onFailure(message: string): void;
  onRunExited(run: Run): void;
}

export class RunSupervision {
  private runs: Run[] = [];
  private processingStatus: ProcessingStatus;
  private terminal: Terminal;
  private expectedRunsByPanel = new Map<string, { runId: string; panelType: PanelType }>();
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
          for (const run of this.runs)
            if (isLiveRun(run)) {
              run.state = RunState.stopped;
              this.processingStatus.stopObservingRun(run.id);
            }
          callbacks.onRunsChanged();
        }
        callbacks.onFailure(message);
      },
    );
  }
  toPanelView(panel: Panel): PanelView {
    const run = this.runs.find(run => run.panelId === panel.id);
    if (!run) return { ...panel };
    const status = run.state === RunState.running ? this.processingStatus.findProcessingState(run.id) : undefined;
    return status ? { ...panel, run, status } : { ...panel, run };
  }
  findPanelLocation(sessionId: string): PanelLocation | undefined {
    const run = this.runs.find(
      run => this.isCurrentRun(run) && this.processingStatus.findSessionId(run.id) === sessionId,
    );
    return run && { projectId: run.projectId, panelId: run.panelId };
  }
  findSessionId(runId: string) {
    return this.processingStatus.findSessionId(runId);
  }
  async waitForFirstSession(runId: string): Promise<string | undefined> {
    const run = this.runs.find(run => run.id === runId);
    return run && this.isCurrentRun(run) ? this.processingStatus.waitForFirstSession(runId) : undefined;
  }
  sendInputOnFirstReadyReport(runId: string, input: string): InputAcceptance {
    const run = this.runs.find(run => run.id === runId);
    const firstReadyReportPromise =
      run && this.isCurrentRun(run) ? this.processingStatus.waitForFirstReadyReport(runId) : undefined;
    if (!firstReadyReportPromise) return { kind: 'refused' };
    const sendInputIfReady = async () => {
      if (await firstReadyReportPromise) await this.sendInput(runId, input);
    };
    return { kind: 'accepted', completionPromise: sendInputIfReady() };
  }
  private isCurrentRun(run: Run) {
    return isLiveRun(run) && this.isExpectedRun(run);
  }
  isExpectedRun(run: Run) {
    return this.expectedRunsByPanel.get(run.panelId)?.runId === run.id;
  }
  private acceptTerminalEvent(event: TerminalEvent) {
    if (event.kind === 'started') {
      if (!this.isExpectedRun(event.run)) return;
      if (!isLiveRun(event.run)) this.processingStatus.stopObservingRun(event.run.id);
      this.runs = this.runs.filter(run => run.panelId !== event.run.panelId).concat(event.run);
      this.callbacks.onRunsChanged();
    } else {
      const run = this.runs.find(run => run.id === event.runId);
      if (!run || run.state !== RunState.running || !this.isExpectedRun(run)) return;
      if (event.kind === 'stopping') {
        this.processingStatus.stopAcceptingReports(run.id);
        return;
      }
      if (event.kind === 'title') {
        const expectedRun = this.expectedRunsByPanel.get(run.panelId);
        if (!expectedRun) return;
        const title = panelTypeDefinitions[expectedRun.panelType].parseTitle(event.title);
        if (title === run.title) return;
        if (title) run.title = title;
        else delete run.title;
        this.callbacks.onRunsChanged();
        return;
      }
      if (event.kind === 'exit') {
        this.processingStatus.stopObservingRun(run.id);
        const controlled = this.controlledStopRunIds.delete(run.id);
        if (controlled) run.state = RunState.stopped;
        else this.runs = this.runs.filter(r => r.id !== run.id);
        if (!controlled) this.callbacks.onRunExited(run);
        this.callbacks.onRunsChanged();
      }
    }
    this.callbacks.onTerminalEvent(event);
  }
  async startRun(project: LaunchingProject, panel: Panel, command: LaunchCommand): Promise<LaunchResult> {
    const runId = randomUUID();
    const replacedRun = this.expectedRunsByPanel.get(panel.id);
    if (replacedRun) this.processingStatus.stopObservingRun(replacedRun.runId);
    this.expectedRunsByPanel.set(panel.id, { runId, panelType: panel.type });
    try {
      const launch = await this.processingStatus.observeRunAndPrepareLaunch(runId, {
        panelType: panel.type,
        command,
        directory: project.directory,
      });
      const run = await this.terminal.startRun({
        id: runId,
        panelId: panel.id,
        projectId: project.id,
        directory: project.directory,
        ...launch,
      });
      return { outcome: run.state === RunState.failed ? 'failed' : 'started', run, panelType: panel.type };
    } catch (error) {
      const observedRun = this.runs.find(run => run.id === runId);
      const run = observedRun ?? {
        id: runId,
        panelId: panel.id,
        projectId: project.id,
        state: this.terminalFailure ? RunState.stopped : RunState.starting,
      };
      if (!observedRun) this.acceptTerminalEvent({ kind: 'started', run });
      return {
        outcome: 'unconfirmed',
        run: structuredClone(run),
        panelType: panel.type,
        reason: encodeMessage('launchUnconfirmed', { reason: toNestedMessage(toErrorMessage(error)) }),
      };
    }
  }
  async stopPanels(panels: Panel[]): Promise<string[]> {
    const panelIds = panels.map(panel => panel.id);
    if (this.terminalFailure && this.runs.some(run => panelIds.includes(run.panelId))) return [this.terminalFailure];
    const failures: string[] = [];
    for (const run of this.runs.filter(run => panelIds.includes(run.panelId) && isLiveRun(run))) {
      this.controlledStopRunIds.add(run.id);
      try {
        await this.terminal.stopRun(run.id);
      } catch (error) {
        failures.push(
          encodeMessage('panelFailure', {
            number: panelIds.indexOf(run.panelId) + 1,
            reason: toNestedMessage(toErrorMessage(error)),
          }),
        );
      }
    }
    return failures;
  }
  async stopPanel(panelId: string) {
    const run = this.runs.find(r => r.panelId === panelId && isLiveRun(r));
    if (!run) return;
    this.controlledStopRunIds.add(run.id);
    try {
      await this.terminal.stopRun(run.id);
    } catch (error) {
      this.controlledStopRunIds.delete(run.id);
      throw error;
    }
  }
  discardPanelRuns(panelIds: string[]) {
    for (const id of panelIds) this.expectedRunsByPanel.delete(id);
    for (const run of this.runs) if (panelIds.includes(run.panelId)) this.processingStatus.stopObservingRun(run.id);
    this.runs = this.runs.filter(r => !panelIds.includes(r.panelId));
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
