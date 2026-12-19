import { encodeMessage } from '../../../localization/messages';
import type { CommandCheck } from '../../../panel-types/contract';
import type { Run, TerminalEvent } from '../../contract';
import type { Terminal } from '../../main';

type Start = Parameters<Terminal['start']>[0];

export class FakeTerminal implements Terminal {
  starts: Start[] = [];
  answer: 'running' | 'failed' | 'none' = 'running';
  private failure?: Error;
  constructor(
    private onEvent: (event: TerminalEvent) => void,
    private onFailure: (message: string, stopped?: boolean) => void,
    private onShutdown: () => Promise<void>,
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
  async start(value: Start): Promise<Run> {
    this.throwIfCrashed();
    this.starts.push(value);
    if (this.answer === 'none') throw new Error(encodeMessage('terminalTimeout'));
    const run: Run = {
      id: value.id,
      panelId: value.panelId,
      projectId: value.projectId,
      state: this.answer,
      pid: this.answer === 'running' ? 1 : undefined,
    };
    this.emitEvent({ kind: 'started', run });
    return run;
  }
  async stop(runId: string) {
    this.throwIfCrashed();
    this.emitEvent({ kind: 'stopping', runId });
    this.emitEvent({ kind: 'exit', runId });
  }
  async sendInput() {
    this.throwIfCrashed();
  }
  async resize() {
    this.throwIfCrashed();
  }
  acknowledgeOutput() {}
  async checkCommand(): Promise<CommandCheck> {
    return { available: true, path: '/bin/agent' };
  }
  async shutdown() {
    await this.onShutdown();
  }
}
