import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createServer, type Server } from 'node:http';
import { RunState, type LaunchCommand, type Run } from '../../shared/model';
import type { PanelType } from '../../shared/panel-types';
import type { ProcessingState } from '../../shared/processing-status';
import type { StatusAdapter, StatusInterpreter } from '../agent-status/adapter';
import { encodeMessage, toNestedMessage } from '../../shared/messages';
import { toErrorMessage } from '../../shared/caught-error';

const reportSchema = z.looseObject({ payload: z.unknown() });
const launchCredentialsSchema = z.looseObject({ runId: z.string(), token: z.string(), agent: z.string() });
const reportPayloadSchema = z.union([
  z.looseObject({ observation: z.literal('lost') }),
  z.record(z.string(), z.unknown()).refine(payload => !('observation' in payload)),
]);

export type SessionReceiver = (sessionId: string) => void;

interface SessionWait {
  handOver: SessionReceiver;
  onReleased: (() => void) | undefined;
}

interface Observation {
  panelType: PanelType;
  token: string;
  accepting: boolean;
  running: boolean;
  state?: ProcessingState;
  sessionId: string | undefined;
  interpreter?: StatusInterpreter;
  sessionWaits: SessionWait[];
  reportedReady: boolean;
  readyWaits: (() => void)[];
  cleanup: (() => Promise<void>) | undefined;
}

interface ObservedLaunch {
  panelType: PanelType;
  command: LaunchCommand;
  directory: string;
}

export class ProcessingStatus {
  private observations = new Map<string, Observation>();
  private server?: Server;
  private endpointPromise?: Promise<string>;
  private cleanupPromises = new Set<Promise<void>>();
  constructor(
    private onStatusChanged: () => void,
    private resourceDirectory: string,
    private adapters: Partial<Record<PanelType, StatusAdapter>>,
  ) {}

  async observeRunAndPrepareLaunch(
    runId: string,
    { panelType, command, directory }: ObservedLaunch,
  ): Promise<{ command: LaunchCommand; extraEnvironment: Record<string, string> }> {
    const adapter = this.adapters[panelType];
    if (!adapter) return { command, extraEnvironment: {} };
    try {
      const observation: Observation = {
        panelType,
        token: randomUUID(),
        accepting: true,
        running: false,
        sessionWaits: [],
        reportedReady: false,
        readyWaits: [],
        sessionId: undefined,
        cleanup: undefined,
      };
      this.observations.set(runId, observation);
      observation.interpreter = adapter.createInterpreter();
      const url = await (this.endpointPromise ??= this.startReportServer());
      const preparedLaunch = await adapter.addStatusReporter({
        command,
        directory,
        resourceDirectory: this.resourceDirectory,
      });
      observation.cleanup = preparedLaunch.cleanup;
      return {
        command: preparedLaunch.command,
        extraEnvironment: {
          ...preparedLaunch.extraEnvironment,
          VIBEBRIDGE_STATUS_CONTEXT: JSON.stringify({ url, runId, agent: panelType, token: observation.token }),
        },
      };
    } catch {
      return { command, extraEnvironment: {} };
    }
  }

  trackRunState(run: Run) {
    const observation = this.observations.get(run.id);
    if (!observation) return;
    observation.running = run.state === RunState.running;
    if (run.state === RunState.failed || run.state === RunState.stopped) this.stopObservingRun(run.id);
  }
  stopAcceptingReports(runId: string) {
    const observation = this.observations.get(runId);
    if (observation) observation.accepting = false;
  }
  stopObservingRun(runId: string) {
    const observation = this.observations.get(runId);
    this.observations.delete(runId);
    for (const wait of observation?.sessionWaits.splice(0) ?? []) wait.onReleased?.();
    if (observation?.cleanup) {
      const cleanupPromise = observation.cleanup();
      this.cleanupPromises.add(cleanupPromise);
      void cleanupPromise.then(
        () => this.cleanupPromises.delete(cleanupPromise),
        () => {},
      );
    }
  }

  findSessionId(runId: string) {
    return this.observations.get(runId)?.sessionId;
  }

  registerFirstSessionCallback(runId: string, handOver: SessionReceiver, onReleased?: () => void) {
    const observation = this.observations.get(runId);
    if (!observation) return false;
    if (observation.sessionId) handOver(observation.sessionId);
    else observation.sessionWaits.push({ handOver, onReleased });
    return true;
  }

  registerFirstReadyCallback(runId: string, onFirstReady: () => void) {
    const observation = this.observations.get(runId);
    if (!observation) return false;
    if (observation.reportedReady) onFirstReady();
    else observation.readyWaits.push(onFirstReady);
    return true;
  }

  findProcessingState(runId: string): ProcessingState | undefined {
    const observation = this.observations.get(runId);
    if (!observation?.running) return undefined;
    return observation.state ?? 'error';
  }

  private startReportServer(): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = (this.server = createServer((request, response) => {
        if (request.method !== 'POST' || request.url !== '/events') {
          response.writeHead(404).end();
          return;
        }
        let body = '',
          byteCount = 0;
        request.setEncoding('utf8');
        request.on('error', () => {});
        request.on('data', chunk => {
          byteCount += Buffer.byteLength(chunk);
          if (byteCount > 64 * 1024) {
            response.writeHead(413).end();
            request.destroy();
          } else body += chunk;
        });
        request.on('end', () => {
          if (byteCount > 64 * 1024) return;
          try {
            response.writeHead(this.acceptReport(JSON.parse(body))).end();
          } catch {
            response.writeHead(400).end();
          }
        });
      }));
      server.requestTimeout = 5000;
      server.on('error', error => {
        reject(error);
        for (const observation of this.observations.values()) {
          observation.state = 'error';
          observation.interpreter?.clearOutcomeState();
        }
        this.onStatusChanged();
      });
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address !== 'string') resolve(`http://127.0.0.1:${address.port}/events`);
      });
    });
  }

  private acceptReport(value: unknown): number {
    const report = reportSchema.safeParse(value);
    if (!report.success) return 400;
    const credentials = launchCredentialsSchema.safeParse(report.data);
    const observation = credentials.success ? this.observations.get(credentials.data.runId) : undefined;
    if (
      !credentials.success ||
      !observation?.accepting ||
      !observation.interpreter ||
      credentials.data.token !== observation.token ||
      credentials.data.agent !== observation.panelType
    )
      return 403;
    const parsedPayload = reportPayloadSchema.safeParse(report.data.payload);
    if (!parsedPayload.success) return 400;
    const payload = parsedPayload.data;
    const state = 'observation' in payload ? 'error' : observation.interpreter.interpretFact(payload);
    const sessionId = observation.interpreter.findSessionId();
    let visible = sessionId !== observation.sessionId;
    observation.sessionId = sessionId;
    if (state === 'error') observation.interpreter.clearOutcomeState();
    if (state !== 'keep' && state !== 'discard' && observation.state !== state) {
      observation.state = state;
      visible = true;
    }
    if (visible && observation.running) this.onStatusChanged();
    if (sessionId) for (const { handOver } of observation.sessionWaits.splice(0)) handOver(sessionId);
    if (state === 'ready') {
      observation.reportedReady = true;
      for (const ready of observation.readyWaits.splice(0)) ready();
    }
    return 204;
  }

  async close() {
    for (const runId of this.observations.keys()) this.stopObservingRun(runId);
    const server = this.server;
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    const results = await Promise.allSettled(this.cleanupPromises);
    const failures = results.flatMap(result => (result.status === 'rejected' ? [result.reason] : []));
    if (failures.length)
      throw new AggregateError(
        failures,
        encodeMessage('statusCleanupFailed', {
          reasons: failures.map(error => toNestedMessage(toErrorMessage(error))),
        }),
      );
  }
}
