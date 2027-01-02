import { encodeMessage } from '#packages/localization/messages';
import type { TerminalFactory } from '#packages/runs/index';
import type { CommandCheck, Run } from '#packages/runs/domain';
import type { Snapshot } from '#shared/snapshot';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { TestContext } from 'node:test';
import { Workbench, type WorkbenchDependencies } from '../../app/main/workbench';
import { requireValue } from '../../app/renderer/common/required';

type Terminal = ReturnType<TerminalFactory>;
export type TerminalEvent = Parameters<Parameters<TerminalFactory>[0]>[0];
type TerminalSize = Parameters<Terminal['resizeRun']>[1];
type Start = Parameters<Terminal['startRun']>[0];
type Answer = 'confirmed' | 'none';

export class FakeTerminal implements Terminal {
  starts: Start[] = [];
  inputs: { runId: string; data: string }[] = [];
  sizes: { runId: string; size: TerminalSize }[] = [];
  stops: string[] = [];
  answer: 'running' | 'failed' | 'none' = 'running';
  stopAnswer: Answer = 'confirmed';
  stopFailuresByRun = new Map<string, Error>();
  missingCommands = new Set<string>();
  inputFailure?: Error;
  private failure?: Error;
  constructor(
    private onEvent: (event: TerminalEvent) => void,
    private onFailure: (message: string, stopped?: boolean) => void,
    private onShutdown: () => Promise<void> = async () => {},
  ) {}
  emitEvent(event: TerminalEvent) {
    this.onEvent(event);
  }
  crash(reason: string) {
    this.failure = new Error(reason);
    this.onFailure(reason, true);
  }
  private throwIfCrashed() {
    if (this.failure) throw this.failure;
  }
  async startRun(value: Start): Promise<Run> {
    this.throwIfCrashed();
    this.starts.push(value);
    if (this.answer === 'none') throw new Error(encodeMessage('terminalTimeout'));
    const state = this.missingCommands.has(value.command.command) ? 'failed' : this.answer;
    const run: Run = {
      id: value.id,
      state,
      pid: state === 'running' ? 1 : undefined,
    };
    this.emitEvent({ kind: 'started', run });
    return run;
  }
  async stopRun(runId: string) {
    this.throwIfCrashed();
    this.stops.push(runId);
    const stopFailure = this.stopFailuresByRun.get(runId);
    if (stopFailure) throw stopFailure;
    if (this.stopAnswer === 'none') throw new Error(encodeMessage('terminalTimeout'));
    this.emitEvent({ kind: 'stopping', runId });
    this.emitEvent({ kind: 'exit', runId });
  }
  async sendInput(runId: string, data: string) {
    this.throwIfCrashed();
    if (this.inputFailure) throw this.inputFailure;
    this.inputs.push({ runId, data });
  }
  async resizeRun(runId: string, size: TerminalSize) {
    this.throwIfCrashed();
    this.sizes.push({ runId, size });
  }
  acknowledgeOutput() {}
  async checkCommand(): Promise<CommandCheck> {
    return { available: true, path: '/bin/agent' };
  }
  async shutdown() {
    await this.onShutdown();
  }
  private findStart(runId: string) {
    return requireValue(
      this.starts.find(start => start.id === runId),
      `a start of run ${runId}`,
    );
  }
  directoryOf(runId: string) {
    return this.findStart(runId).directory;
  }
  inputsOf(runId: string) {
    return this.inputs.filter(input => input.runId === runId).map(input => input.data);
  }
  commandOf(runId: string) {
    return this.findStart(runId).command;
  }
  async reportStatus(runId: string, payload: Record<string, unknown>) {
    const context = JSON.parse(
      requireValue(
        this.findStart(runId).extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT,
        `the reporting credentials of run ${runId}`,
      ),
    );
    const response = await fetch(context.url, { method: 'POST', body: JSON.stringify({ ...context, payload }) });
    await response.text();
    if (response.status !== 204) throw new Error(`The status report of run ${runId} was refused: ${response.status}`);
  }
}

export function createFakeTerminals() {
  const created: FakeTerminal[] = [];
  const createTerminal: TerminalFactory = (onEvent, onFailure) => {
    const terminal = new FakeTerminal(onEvent, onFailure);
    created.push(terminal);
    return terminal;
  };
  return {
    createTerminal,
    latest: () => requireValue(created.at(-1), 'a terminal the Workbench created'),
  };
}

export const openFakeTerminalWorkbenchAt = (directory: string) =>
  Workbench.open(directory, { createTerminal: createFakeTerminals().createTerminal });

export async function openFakeTerminalWorkbench(
  context: TestContext,
  scope: string,
  dependencies: Partial<Pick<WorkbenchDependencies, 'forges'>> = {},
) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', `${scope}-`));
  let terminals = createFakeTerminals();
  const open = () => Workbench.open(directory, { ...dependencies, createTerminal: terminals.createTerminal });
  let workbench = await open();
  context.after(async () => {
    await workbench.quit();
    await rm(directory, { recursive: true, force: true });
  });
  return {
    directory,
    get workbench() {
      return workbench;
    },
    terminal: () => terminals.latest(),
    async reopen() {
      await workbench.quit();
      terminals = createFakeTerminals();
      workbench = await open();
      return workbench;
    },
  };
}

export async function drainQueueBySavingNavigation(workbench: Workbench) {
  const { navigation } = workbench.buildSnapshot();
  await workbench.saveSidebar('navigation', navigation);
}

export function waitForSnapshot(workbench: Workbench, check: (snapshot: Snapshot) => boolean) {
  return new Promise<Snapshot>(resolve => {
    const current = workbench.buildSnapshot();
    if (check(current)) {
      resolve(current);
      return;
    }
    const stop = workbench.subscribe(event => {
      if (event.kind !== 'snapshot' || !check(event.snapshot)) return;
      stop();
      resolve(event.snapshot);
    });
  });
}
