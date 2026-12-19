import { randomUUID } from 'node:crypto';
import { encodeMessage, toNestedMessage } from '../../localization/messages';
import { isLiveRun, type Run, type RunEvent, type TerminalEvent, type TerminalSize } from '../contract';
import {
  panelTypeDefinitions,
  type LaunchCommand,
  type LaunchResult,
  type PanelType,
} from '../../panel-types/contract';
import { ProcessingStatus, type SessionReceiver } from './processing-status';
import { statusAdapters, type StatusAdapter } from '../../agent-status/main';
import type { ProcessingState } from '../../agent-status/contract';
import type { TerminalClient } from '../../terminal/main';
import { RunState } from '../../terminal/contract';
import { toErrorMessage } from '../../kit/caught-error';

export type Terminal = Pick<
  TerminalClient,
  'start' | 'checkCommand' | 'sendInput' | 'resize' | 'stop' | 'acknowledgeOutput' | 'shutdown'
>;
export type TerminalFactory = (
  onEvent: (event: TerminalEvent) => void,
  onFailure: (message: string, stopped?: boolean) => void,
) => Terminal;

export interface SupervisionDependencies {
  createTerminal: TerminalFactory;
  statusAdapters?: Partial<Record<PanelType, StatusAdapter>>;
}

interface Panel {
  id: string;
  type: PanelType;
}
interface Project {
  id: string;
  directory: string;
}

export interface PanelLocation {
  projectId: string;
  panelId: string;
}

export interface SupervisionCallbacks {
  onRunsChanged(): void;
  onTerminalEvent(event: RunEvent): void;
  onFailure(message: string): void;
  onRunExited(run: Run): void;
}

export class RunSupervision {
  private runs: Run[] = [];
  private processing: ProcessingStatus;
  private terminal: Terminal;
  private expectedRuns = new Map<string, { runId: string; panelType: PanelType }>();
  private controlledStops = new Set<string>();
  private terminalFailure?: string;
  constructor(
    dataDirectory: string,
    private callbacks: SupervisionCallbacks,
    { createTerminal, statusAdapters: adapters = statusAdapters }: SupervisionDependencies,
  ) {
    this.processing = new ProcessingStatus(() => callbacks.onRunsChanged(), dataDirectory, adapters);
    this.terminal = createTerminal(
      event => this.acceptTerminalEvent(event),
      (message, stopped) => {
        if (stopped) {
          this.terminalFailure = message;
          for (const run of this.runs)
            if (isLiveRun(run)) {
              run.state = RunState.stopped;
              this.processing.stopObservingRun(run.id);
            }
          callbacks.onRunsChanged();
        }
        callbacks.onFailure(message);
      },
    );
  }
  toPanelView<P extends Panel>(panel: P): P & { run?: Run; status?: ProcessingState } {
    const run = this.runs.find(run => run.panelId === panel.id);
    if (!run) return { ...panel };
    const status = this.processing.findProcessingState(run, panel.type);
    return status ? { ...panel, run, status } : { ...panel, run };
  }
  findPanelLocation(sessionId: string): PanelLocation | undefined {
    const run = this.runs.find(run => this.isCurrentRun(run) && this.processing.findSessionId(run.id) === sessionId);
    return run && { projectId: run.projectId, panelId: run.panelId };
  }
  registerFirstSessionCallback(runId: string, handOver: SessionReceiver, onReleased?: () => void) {
    const run = this.runs.find(run => run.id === runId);
    return !!run && this.isCurrentRun(run) && this.processing.registerFirstSessionCallback(runId, handOver, onReleased);
  }
  registerFirstReadyCallback(runId: string, onFirstReady: () => void) {
    const run = this.runs.find(run => run.id === runId);
    return !!run && this.isCurrentRun(run) && this.processing.registerFirstReadyCallback(runId, onFirstReady);
  }
  private isCurrentRun(run: Run) {
    return isLiveRun(run) && this.isExpected(run);
  }
  isExpected(run: Run) {
    return this.expectedRuns.get(run.panelId)?.runId === run.id;
  }
  private acceptTerminalEvent(event: TerminalEvent) {
    if (event.kind === 'started') {
      if (!this.isExpected(event.run)) return;
      this.processing.trackRunState(event.run);
      this.runs = this.runs.filter(run => run.panelId !== event.run.panelId).concat(event.run);
      this.callbacks.onRunsChanged();
    } else {
      const run = this.runs.find(run => run.id === event.runId);
      if (!run || run.state !== RunState.running || !this.isExpected(run)) return;
      if (event.kind === 'stopping') {
        this.processing.stopAcceptingReports(run.id);
        return;
      }
      if (event.kind === 'title') {
        const expected = this.expectedRuns.get(run.panelId);
        if (!expected) return;
        const title = panelTypeDefinitions[expected.panelType].parseTitle(event.title);
        if (title === run.title) return;
        if (title) run.title = title;
        else delete run.title;
        this.callbacks.onRunsChanged();
        return;
      }
      if (event.kind === 'exit') {
        this.processing.stopObservingRun(run.id);
        const controlled = this.controlledStops.delete(run.id);
        if (controlled) run.state = RunState.stopped;
        else this.runs = this.runs.filter(r => r.id !== run.id);
        if (!controlled) this.callbacks.onRunExited(run);
        this.callbacks.onRunsChanged();
      }
    }
    this.callbacks.onTerminalEvent(event);
  }
  async start(project: Project, panel: Panel, command: LaunchCommand): Promise<LaunchResult<Run>> {
    const id = randomUUID();
    this.expectedRuns.set(panel.id, { runId: id, panelType: panel.type });
    try {
      const launch = await this.processing.observeRunAndPrepareLaunch(id, {
        panelType: panel.type,
        command,
        directory: project.directory,
      });
      const run = await this.terminal.start({
        id,
        panelId: panel.id,
        projectId: project.id,
        directory: project.directory,
        ...launch,
      });
      return { outcome: run.state === RunState.failed ? 'failed' : 'started', run, panelType: panel.type };
    } catch (error) {
      const observed = this.runs.find(run => run.id === id);
      const run = observed ?? {
        id,
        panelId: panel.id,
        projectId: project.id,
        state: this.terminalFailure ? RunState.stopped : RunState.starting,
      };
      if (!observed) this.acceptTerminalEvent({ kind: 'started', run });
      return {
        outcome: 'unconfirmed',
        run: structuredClone(run),
        panelType: panel.type,
        reason: encodeMessage('launchUnconfirmed', { reason: toNestedMessage(toErrorMessage(error)) }),
      };
    }
  }
  async stopPanels(panels: Panel[]): Promise<string[]> {
    const ids = panels.map(panel => panel.id);
    if (this.terminalFailure && this.runs.some(run => ids.includes(run.panelId))) return [this.terminalFailure];
    const failures: string[] = [];
    for (const run of this.runs.filter(run => ids.includes(run.panelId) && isLiveRun(run))) {
      this.controlledStops.add(run.id);
      try {
        await this.terminal.stop(run.id);
      } catch (error) {
        failures.push(
          encodeMessage('panelFailure', {
            number: ids.indexOf(run.panelId) + 1,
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
    this.controlledStops.add(run.id);
    try {
      await this.terminal.stop(run.id);
    } catch (error) {
      this.controlledStops.delete(run.id);
      throw error;
    }
  }
  discardPanelRuns(panelIds: string[]) {
    for (const id of panelIds) this.expectedRuns.delete(id);
    for (const run of this.runs) if (panelIds.includes(run.panelId)) this.processing.stopObservingRun(run.id);
    this.runs = this.runs.filter(r => !panelIds.includes(r.panelId));
  }
  sendInput(runId: string, data: string) {
    return this.terminal.sendInput(runId, data);
  }
  resize(runId: string, size: TerminalSize) {
    return this.terminal.resize(runId, size);
  }
  acknowledgeOutput(runId: string, characters: number) {
    this.terminal.acknowledgeOutput(runId, characters);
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
      await this.processing.close();
    } catch (failure) {
      error ??= failure;
    }
    if (error) throw error;
  }
}
