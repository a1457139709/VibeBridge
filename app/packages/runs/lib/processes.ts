import { encodeMessage } from '#packages/localization/messages';
import { findErrorCode } from '#shared/caught-error';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface ProcessIdentity {
  pid: number;
  parentPid: number;
  startedAt: string;
  ownerId?: string | undefined;
}
const runFile = promisify(execFile);
function readUserId(): number {
  if (!process.getuid) throw new Error(encodeMessage('processInspectionFailed'));
  return process.getuid();
}
async function runPs(args: string[]): Promise<string | undefined> {
  const psPromise = runFile('/bin/ps', args, {
    timeout: 1000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  });
  try {
    const { stdout } = await psPromise;
    return psPromise.child.killed ? undefined : stdout;
  } catch (error) {
    if (psPromise.child.killed) return undefined;
    throw error;
  }
}
async function readPsOutput(args: string[]): Promise<string> {
  try {
    const output = (await runPs(args)) ?? (await runPs(args));
    if (output === undefined) throw new Error('ps timed out twice');
    return output;
  } catch {
    throw new Error(encodeMessage('processInspectionFailed'));
  }
}
export async function readProcessTable(includeOwners = false): Promise<ProcessIdentity[]> {
  const stdout = await readPsOutput(
    includeOwners
      ? ['-Eww', '-U', String(readUserId()), '-o', 'pid=,ppid=,lstart=,state=,command=']
      : ['-axo', 'pid=,ppid=,lstart=,state='],
  );
  return stdout.split('\n').flatMap(line => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(\S+)(.*)$/);
    if (!match || match[4].includes('Z')) return [];
    const ownerId = match[5].match(/(?:^|\s)VIBEBRIDGE_RUN_OWNER=([a-f0-9-]+:[a-f0-9-]+)(?:\s|$)/)?.[1];
    return [{ pid: Number(match[1]), parentPid: Number(match[2]), startedAt: match[3], ownerId }];
  });
}

export function collectOwnedProcessTree(
  table: ProcessIdentity[],
  knownProcesses: ProcessIdentity[],
  ownerId?: string,
): ProcessIdentity[] {
  const ownedProcesses = table.filter(
    row =>
      knownProcesses.some(p => p.pid === row.pid && p.startedAt === row.startedAt) ||
      (ownerId && (row.ownerId === ownerId || row.ownerId?.startsWith(`${ownerId}:`))),
  );
  for (let previousCount = -1; previousCount !== ownedProcesses.length;) {
    previousCount = ownedProcesses.length;
    for (const row of table)
      if (!ownedProcesses.some(p => p.pid === row.pid) && ownedProcesses.some(p => p.pid === row.parentPid))
        ownedProcesses.push(row);
  }
  return ownedProcesses;
}

export async function stopProcesses(
  knownProcesses: ProcessIdentity[],
  ownerId?: string,
  onForceKilled?: () => void,
): Promise<void> {
  const deadline = Date.now() + 2000;
  let remainingProcesses = collectOwnedProcessTree(await readProcessTable(!!ownerId), knownProcesses, ownerId);
  const signalProcesses = (processes: ProcessIdentity[], signal: NodeJS.Signals) => {
    for (const processInfo of [...processes].reverse()) {
      try {
        process.kill(processInfo.pid, signal);
      } catch (error) {
        if (findErrorCode(error) !== 'ESRCH') throw error;
      }
    }
  };
  signalProcesses(remainingProcesses, 'SIGTERM');
  while (remainingProcesses.length && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 40));
    remainingProcesses = collectOwnedProcessTree(await readProcessTable(!!ownerId), remainingProcesses, ownerId);
  }
  if (remainingProcesses.length) {
    signalProcesses(remainingProcesses, 'SIGKILL');
    onForceKilled?.();
    const forcedDeadline = Date.now() + 1000;
    while (remainingProcesses.length && Date.now() < forcedDeadline) {
      await new Promise(resolve => setTimeout(resolve, 40));
      remainingProcesses = collectOwnedProcessTree(await readProcessTable(!!ownerId), remainingProcesses, ownerId);
    }
  }
  if (remainingProcesses.length) throw new Error(encodeMessage('processStopFailed'));
}
