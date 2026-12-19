import { encodeMessage, toNestedMessage } from '../localization/messages';
import { createTitleParser } from './lib/titles';
import * as pty from 'node-pty';
import { readLoginEnvironment, resolveExecutable } from './lib/environment';
import { collectOwnedProcessTree, readProcessTable, stopProcesses, type ProcessIdentity } from './lib/processes';
import { recordFailure } from './lib/failure';
import { toErrorMessage } from '../kit/caught-error';
import {
  hostRequestSchema,
  findRequestId,
  type HostOperation,
  type HostReport,
  type TerminalEvent,
  type TerminalRun,
} from './lib/protocol';
import { RunState } from './contract';

interface ManagedRun {
  run: TerminalRun;
  terminal: pty.IPty;
  processes: ProcessIdentity[];
  stopping: boolean;
  stopTask?: Promise<void>;
  unacknowledgedOutput: number;
  paused: boolean;
  draining: boolean;
}
const runs = new Map<string, ManagedRun>();
function readWorkbenchVariable(name: 'VIBEBRIDGE_HOST_OWNER' | 'VIBEBRIDGE_FAULT_FILE'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is unset: the terminal host runs only as the Workbench's child process`);
  return value;
}
const owner = readWorkbenchVariable('VIBEBRIDGE_HOST_OWNER');
let environment: Promise<Record<string, string>> | undefined;
let shuttingDown = false;
const sendReport = (message: HostReport) => {
  if (process.connected) process.send?.(message, () => {});
};
const emitEvent = (event: TerminalEvent) => sendReport({ kind: 'event', event });
let sampling: Promise<void> | undefined;
function sampleAndReportProcesses(): Promise<void> {
  sampling ??= (async () => {
    const table = await readProcessTable();
    for (const entry of runs.values()) entry.processes = collectOwnedProcessTree(table, entry.processes);
    sendReport({ kind: 'processes', processes: [...runs.values()].flatMap(entry => entry.processes) });
  })().finally(() => {
    sampling = undefined;
  });
  return sampling;
}
const sampler = setInterval(() => {
  void sampleAndReportProcesses().catch(error => console.error(error.message));
}, 500);

function startDraining(entry: ManagedRun) {
  entry.draining = true;
  entry.terminal.resume();
}

async function stopRun(id: string) {
  const entry = runs.get(id);
  if (!entry) return;
  if (entry.stopTask) return entry.stopTask;
  entry.stopping = true;
  emitEvent({ kind: 'stopping', runId: id });
  entry.stopTask = (async () => {
    await sampleAndReportProcesses();
    await stopProcesses(entry.processes, `${owner}:${id}`, () => startDraining(entry));
    runs.delete(id);
    emitEvent({ kind: 'exit', runId: id });
  })();
  return entry.stopTask;
}

let shutdownTask: Promise<void> | undefined;
function shutDownHost(): Promise<void> {
  if (shutdownTask) return shutdownTask;
  shuttingDown = true;
  clearInterval(sampler);
  for (const entry of runs.values()) {
    entry.stopping = true;
    emitEvent({ kind: 'stopping', runId: entry.run.id });
  }
  shutdownTask = (async () => {
    await sampling;
    await stopProcesses(
      [...runs.values()].flatMap(entry => entry.processes),
      owner,
      () => {
        for (const entry of runs.values()) startDraining(entry);
      },
    );
    runs.clear();
  })();
  return shutdownTask;
}

async function performOperation(request: HostOperation) {
  if (request.operation === 'shutdown') {
    await shutDownHost();
    return;
  }
  if (shuttingDown) throw new Error(encodeMessage('quitting'));
  if (request.operation === 'check-command') {
    try {
      environment ??= readLoginEnvironment();
      return { available: true, path: await resolveExecutable(request.value, await environment) };
    } catch (error) {
      return {
        available: false,
        message: encodeMessage('commandUnavailable', { reason: toNestedMessage(toErrorMessage(error)) }),
      };
    }
  }
  if (request.operation === 'start') {
    const { id, panelId, projectId, directory, command, extraEnvironment } = request.value;
    try {
      environment ??= readLoginEnvironment();
      const env = await environment;
      const program = await resolveExecutable(command.command, env);
      if (shuttingDown) throw new Error(encodeMessage('quitting'));
      const terminal = pty.spawn(program, command.args, {
        cwd: directory,
        env: { ...env, ...extraEnvironment, VIBEBRIDGE_RUN_OWNER: `${owner}:${id}` },
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
      });
      const run: TerminalRun = { id, panelId, projectId, pid: terminal.pid, state: RunState.running };
      const entry: ManagedRun = {
        run,
        terminal,
        processes: [],
        stopping: false,
        unacknowledgedOutput: 0,
        paused: false,
        draining: false,
      };
      runs.set(id, entry);
      emitEvent({ kind: 'started', run });
      const parseTitles = createTitleParser(title => emitEvent({ kind: 'title', runId: id, title }));
      terminal.onData(data => {
        parseTitles(data);
        entry.unacknowledgedOutput += data.length;
        emitEvent({ kind: 'output', runId: id, data });
        if (!entry.draining && entry.unacknowledgedOutput >= 128 * 1024) {
          terminal.pause();
          entry.paused = true;
        }
      });
      terminal.onExit(() => {
        if (entry.stopping) return;
        void stopRun(id).catch(error => sendReport({ kind: 'failure', message: String(error) }));
      });
      const identity = (await readProcessTable()).find(p => p.pid === terminal.pid);
      if (identity) entry.processes = [identity];
      await sampleAndReportProcesses();
      return run;
    } catch (error) {
      console.error('Agent launch failed:', error);
      const run: TerminalRun = { id, panelId, projectId, state: RunState.failed };
      emitEvent({ kind: 'started', run });
      return run;
    }
  }
  const entry = runs.get(request.value.runId);
  if (request.operation === 'resize' && (!entry || entry.stopping)) return;
  if (request.operation === 'input' && entry?.stopping) return;
  if (!entry || entry.stopping) throw new Error(encodeMessage('runInvalid'));
  if (request.operation === 'input') {
    const { data } = request.value;
    if (data.length > 1024 * 1024) throw new Error(encodeMessage('terminalInputInvalid'));
    entry.terminal.write(data);
  } else if (request.operation === 'resize') {
    const { cols, rows } = request.value;
    if (![cols, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 1000))
      throw new Error(encodeMessage('terminalSizeInvalid'));
    entry.terminal.resize(cols, rows);
  } else await stopRun(request.value.runId);
}

let requests = Promise.resolve();
process.on('message', (received: unknown) => {
  const parsed = hostRequestSchema.safeParse(received);
  if (!parsed.success) {
    const id = findRequestId(received);
    if (id !== undefined) sendReport({ kind: 'error', id, message: encodeMessage('terminalRequestInvalid') });
    else console.error(encodeMessage('terminalRequestInvalid'));
    return;
  }
  const request = parsed.data;
  if (request.operation === 'output-consumed') {
    const entry = runs.get(request.value.runId);
    const { characters } = request.value;
    if (entry && Number.isInteger(characters) && characters > 0 && characters <= entry.unacknowledgedOutput) {
      entry.unacknowledgedOutput -= characters;
      if (entry.paused && entry.unacknowledgedOutput < 64 * 1024) {
        entry.paused = false;
        entry.terminal.resume();
      }
    }
    return;
  }
  requests = requests.then(async () => {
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
