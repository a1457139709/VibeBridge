import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
import { createTitleParser } from './titles';
import * as pty from 'node-pty';
import { findExecutable, readLoginEnvironment } from '#packages/user-environment/index';
import { type Run, RunState } from './run';
import { collectOwnedProcessTree, readProcessTable, stopProcesses, type ProcessIdentity } from './processes';
import { recordFailure } from './failure';
import { toErrorMessage } from '#shared/caught-error';
import {
  hostRequestSchema,
  findRequestId,
  type HostOperation,
  type HostReport,
  type TerminalEvent,
} from './terminal-protocol';

interface ManagedRun {
  run: Run;
  terminal: pty.IPty;
  processes: ProcessIdentity[];
  stopping: boolean;
  stopPromise?: Promise<void>;
  unacknowledgedCharacterCount: number;
  paused: boolean;
  draining: boolean;
}
const runsById = new Map<string, ManagedRun>();
function readWorkbenchVariable(name: 'VIBEBRIDGE_HOST_OWNER' | 'VIBEBRIDGE_FAULT_FILE'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is unset: the terminal host runs only as the Workbench's child process`);
  return value;
}
const ownerId = readWorkbenchVariable('VIBEBRIDGE_HOST_OWNER');
let environmentPromise: Promise<Record<string, string>> | undefined;
let shuttingDown = false;
const sendReport = (message: HostReport) => {
  if (process.connected) process.send?.(message, () => {});
};
const emitEvent = (event: TerminalEvent) => sendReport({ kind: 'event', event });
let samplingPromise: Promise<void> | undefined;
function sampleAndReportProcesses(): Promise<void> {
  samplingPromise ??= (async () => {
    const table = await readProcessTable();
    for (const managedRun of runsById.values())
      managedRun.processes = collectOwnedProcessTree(table, managedRun.processes);
    sendReport({ kind: 'processes', processes: [...runsById.values()].flatMap(managedRun => managedRun.processes) });
  })().finally(() => {
    samplingPromise = undefined;
  });
  return samplingPromise;
}
const samplingInterval = setInterval(() => {
  void sampleAndReportProcesses().catch(error => console.error(error.message));
}, 500);

function startDraining(managedRun: ManagedRun) {
  managedRun.draining = true;
  managedRun.terminal.resume();
}

async function stopRun(id: string) {
  const managedRun = runsById.get(id);
  if (!managedRun) return;
  if (managedRun.stopPromise) return managedRun.stopPromise;
  managedRun.stopping = true;
  emitEvent({ kind: 'stopping', runId: id });
  managedRun.stopPromise = (async () => {
    await sampleAndReportProcesses();
    await stopProcesses(managedRun.processes, `${ownerId}:${id}`, () => startDraining(managedRun));
    runsById.delete(id);
    emitEvent({ kind: 'exit', runId: id });
  })().catch(error => {
    delete managedRun.stopPromise;
    throw error;
  });
  return managedRun.stopPromise;
}

let shutdownPromise: Promise<void> | undefined;
function shutDownHost(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  clearInterval(samplingInterval);
  for (const managedRun of runsById.values()) {
    managedRun.stopping = true;
    emitEvent({ kind: 'stopping', runId: managedRun.run.id });
  }
  shutdownPromise = (async () => {
    await samplingPromise;
    await stopProcesses(
      [...runsById.values()].flatMap(managedRun => managedRun.processes),
      ownerId,
      () => {
        for (const managedRun of runsById.values()) startDraining(managedRun);
      },
    );
    runsById.clear();
  })();
  return shutdownPromise;
}

async function requireExecutable(command: string, environment: Record<string, string>): Promise<string> {
  const path = await findExecutable(command, environment);
  if (!path) throw new Error(encodeMessage('launchFailed'));
  return path;
}

async function performOperation(request: HostOperation) {
  if (request.operation === 'shutdown') {
    await shutDownHost();
    return;
  }
  if (shuttingDown) throw new Error(encodeMessage('quitting'));
  if (request.operation === 'check-command') {
    try {
      environmentPromise ??= readLoginEnvironment();
      return { available: true, path: await requireExecutable(request.value, await environmentPromise) };
    } catch (error) {
      return {
        available: false,
        message: encodeMessage('commandUnavailable', { reason: toNestedMessage(toErrorMessage(error)) }),
      };
    }
  }
  if (request.operation === 'start') {
    const { id, directory, command, extraEnvironment } = request.value;
    try {
      environmentPromise ??= readLoginEnvironment();
      const environment = await environmentPromise;
      const program = await requireExecutable(command.command, environment);
      if (shuttingDown) throw new Error(encodeMessage('quitting'));
      const terminal = pty.spawn(program, command.args, {
        cwd: directory,
        env: { ...environment, ...extraEnvironment, VIBEBRIDGE_RUN_OWNER: `${ownerId}:${id}` },
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
      });
      const run: Run = { id, pid: terminal.pid, state: RunState.running };
      const managedRun: ManagedRun = {
        run,
        terminal,
        processes: [],
        stopping: false,
        unacknowledgedCharacterCount: 0,
        paused: false,
        draining: false,
      };
      runsById.set(id, managedRun);
      emitEvent({ kind: 'started', run });
      const parseTitles = createTitleParser(title => emitEvent({ kind: 'title', runId: id, title }));
      terminal.onData(data => {
        parseTitles(data);
        managedRun.unacknowledgedCharacterCount += data.length;
        emitEvent({ kind: 'output', runId: id, data });
        if (!managedRun.draining && managedRun.unacknowledgedCharacterCount >= 128 * 1024) {
          terminal.pause();
          managedRun.paused = true;
        }
      });
      terminal.onExit(() => {
        if (managedRun.stopPromise || shuttingDown) return;
        void stopRun(id).catch(error => sendReport({ kind: 'failure', message: String(error) }));
      });
      const identity = (await readProcessTable()).find(p => p.pid === terminal.pid);
      if (identity) managedRun.processes = [identity];
      await sampleAndReportProcesses();
      return run;
    } catch (error) {
      console.error('Agent launch failed:', error);
      const run: Run = { id, state: RunState.failed };
      emitEvent({ kind: 'started', run });
      return run;
    }
  }
  const managedRun = runsById.get(request.value.runId);
  if (request.operation === 'stop') {
    if (!managedRun) throw new Error(encodeMessage('runInvalid'));
    await stopRun(request.value.runId);
    return;
  }
  if (request.operation === 'resize' && (!managedRun || managedRun.stopping)) return;
  if (request.operation === 'input' && managedRun?.stopping) return;
  if (!managedRun || managedRun.stopping) throw new Error(encodeMessage('runInvalid'));
  if (request.operation === 'input') {
    const { input } = request.value;
    if (input.length > 1024 * 1024) throw new Error(encodeMessage('terminalInputInvalid'));
    managedRun.terminal.write(input);
  } else {
    const { cols, rows } = request.value;
    if (![cols, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 1000))
      throw new Error(encodeMessage('terminalSizeInvalid'));
    managedRun.terminal.resize(cols, rows);
  }
}

let requestQueuePromise = Promise.resolve();
process.on('message', (received: unknown) => {
  const parsedRequest = hostRequestSchema.safeParse(received);
  if (!parsedRequest.success) {
    const id = findRequestId(received);
    if (id !== undefined) sendReport({ kind: 'error', id, message: encodeMessage('terminalRequestInvalid') });
    else console.error(encodeMessage('terminalRequestInvalid'));
    return;
  }
  const request = parsedRequest.data;
  if (request.operation === 'output-consumed') {
    const managedRun = runsById.get(request.value.runId);
    const { characterCount } = request.value;
    if (
      managedRun &&
      Number.isInteger(characterCount) &&
      characterCount > 0 &&
      characterCount <= managedRun.unacknowledgedCharacterCount
    ) {
      managedRun.unacknowledgedCharacterCount -= characterCount;
      if (managedRun.paused && managedRun.unacknowledgedCharacterCount < 64 * 1024) {
        managedRun.paused = false;
        managedRun.terminal.resume();
      }
    }
    return;
  }
  requestQueuePromise = requestQueuePromise.then(async () => {
    try {
      sendReport({ kind: 'reply', id: request.id, result: await performOperation(request) });
    } catch (error) {
      sendReport({ kind: 'error', id: request.id, message: toErrorMessage(error) });
    }
    if (request.operation === 'shutdown' && process.connected) process.disconnect?.();
  });
});
process.on('disconnect', () => {
  const unexpected = !shuttingDown;
  void (async () => {
    let cleanupError: unknown;
    try {
      await shutDownHost();
    } catch (error) {
      cleanupError = error;
    }
    if (unexpected)
      await recordFailure(readWorkbenchVariable('VIBEBRIDGE_FAULT_FILE'), {
        source: 'main',
        message: encodeMessage('mainDisconnected'),
        cleanupError,
      });
    else if (cleanupError) console.error(cleanupError);
  })()
    .catch(error => console.error(encodeMessage('failureRecordFailed', { reason: toNestedMessage(error.message) })))
    .finally(() => process.exit());
});
