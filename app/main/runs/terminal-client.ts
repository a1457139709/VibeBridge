import { encodeMessage, toNestedMessage } from '../../shared/messages';
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TerminalEvent, TerminalSize } from '../../shared/model';
import { stopProcesses, type ProcessIdentity } from '../../terminal/processes';
import { recordFailure } from '../../terminal/failure';
import { toErrorMessage } from '../../shared/caught-error';
import {
  commandCheckSchema,
  completionSchema,
  hostReportSchema,
  runSchema,
  type HostOperation,
  type HostRequest,
  type RunStart,
} from '../../terminal/protocol';
import type { z } from 'zod';

type Operation = WithoutId<HostOperation>;
type WithoutId<O> = O extends unknown ? Omit<O, 'id'> : never;
interface PendingRequest {
  resolveResult(result: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export class TerminalClient {
  private child: ChildProcess;
  private pendingRequestsById = new Map<number, PendingRequest>();
  private lastRequestId = 0;
  private processes: ProcessIdentity[] = [];
  private closing = false;
  private failure?: Error;
  private ownerId = randomUUID();
  private cleanupPromise?: Promise<void>;
  private exitPromise: Promise<void>;
  constructor(
    dataDirectory: string,
    onEvent: (event: TerminalEvent) => void,
    onFailure: (message: string, stopped?: boolean) => void,
  ) {
    const faultFile = join(dataDirectory, 'last-failure.json');
    this.child = fork(join(__dirname, 'terminal.cjs'), [], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        VIBEBRIDGE_HOST_OWNER: this.ownerId,
        VIBEBRIDGE_FAULT_FILE: faultFile,
      },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    this.exitPromise = new Promise(resolve => this.child.once('exit', () => resolve()));
    this.child.on('message', (hostMessage: unknown) => {
      if (this.failure) return;
      const parsedReport = hostReportSchema.safeParse(hostMessage);
      if (!parsedReport.success) {
        onFailure(encodeMessage('terminalReportInvalid'));
        return;
      }
      const report = parsedReport.data;
      if (report.kind === 'event') onEvent(report.event);
      else if (report.kind === 'processes') this.processes = report.processes;
      else if (report.kind === 'failure') onFailure(report.message);
      else {
        const request = this.pendingRequestsById.get(report.id);
        if (!request) return;
        clearTimeout(request.timer);
        this.pendingRequestsById.delete(report.id);
        if (report.kind === 'error') request.reject(new Error(report.message));
        else request.resolveResult(report.result);
      }
    });
    const fail = (error: Error) => {
      if (this.failure) return;
      this.failure = error;
      for (const request of this.pendingRequestsById.values()) {
        clearTimeout(request.timer);
        request.reject(error);
      }
      this.pendingRequestsById.clear();
      if (!this.closing) {
        onFailure(error.message, true);
        this.cleanupPromise = (async () => {
          let cleanupError: unknown;
          try {
            await stopProcesses(this.processes, this.ownerId);
          } catch (error) {
            cleanupError = error;
            onFailure(toErrorMessage(error));
          }
          await recordFailure(faultFile, { source: 'terminal', message: error.message, cleanupError });
        })().catch(error =>
          onFailure(encodeMessage('failureRecordFailed', { reason: toNestedMessage(error.message) })),
        );
      }
    };
    this.child.on('error', fail);
    this.child.on('exit', (code, signal) =>
      fail(
        new Error(
          encodeMessage('terminalHostExited', {
            reason: signal ?? toNestedMessage(encodeMessage('exitCode', { code: code ?? '' })),
          }),
        ),
      ),
    );
  }
  private requestFromHost<T>(operation: Operation, resultSchema: z.ZodType<T>): Promise<T> {
    if (this.closing && operation.operation !== 'shutdown') return Promise.reject(new Error(encodeMessage('quitting')));
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.lastRequestId;
      const timer = setTimeout(() => {
        this.pendingRequestsById.delete(id);
        reject(new Error(encodeMessage('terminalTimeout')));
      }, 10000);
      const resolveResult = (value: unknown) => {
        const parsedResult = resultSchema.safeParse(value);
        if (parsedResult.success) resolve(parsedResult.data);
        else reject(new Error(encodeMessage('terminalReportInvalid')));
      };
      this.pendingRequestsById.set(id, { resolveResult, reject, timer });
      this.sendToHost({ ...operation, id }, error => {
        if (error) {
          clearTimeout(timer);
          this.pendingRequestsById.delete(id);
          reject(error);
        }
      });
    });
  }
  private sendToHost(request: HostRequest, onSent: (error: Error | null) => void) {
    this.child.send(request, onSent);
  }
  start(runStart: RunStart) {
    return this.requestFromHost({ operation: 'start', value: runStart }, runSchema);
  }
  checkCommand(command: string) {
    return this.requestFromHost({ operation: 'check-command', value: command }, commandCheckSchema);
  }
  sendInput(runId: string, input: string) {
    return this.requestFromHost({ operation: 'input', value: { runId, data: input } }, completionSchema);
  }
  resize(runId: string, size: TerminalSize) {
    return this.closing
      ? Promise.resolve()
      : this.requestFromHost({ operation: 'resize', value: { runId, ...size } }, completionSchema);
  }
  stop(runId: string) {
    return this.requestFromHost({ operation: 'stop', value: { runId } }, completionSchema);
  }
  acknowledgeOutput(runId: string, characterCount: number) {
    if (!this.failure && this.child.connected) {
      this.sendToHost({ operation: 'output-consumed', value: { runId, characters: characterCount } }, () => {});
    }
  }
  async shutdown() {
    this.closing = true;
    try {
      await this.requestFromHost({ operation: 'shutdown' }, completionSchema);
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          this.exitPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(encodeMessage('terminalQuitTimeout'))), 1000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      this.child.kill('SIGKILL');
      await this.cleanupPromise;
      await stopProcesses(this.processes, this.ownerId);
      throw error;
    }
  }
}
