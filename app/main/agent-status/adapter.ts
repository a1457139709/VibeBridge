import { join } from 'node:path';
import type { LaunchCommand } from '../../shared/model';
import type { ProcessingState } from '../../shared/processing-status';

export type Payload = Record<string, unknown>;
export type Transition = ProcessingState | 'keep';
export type Outcome = Transition | 'discard';
export interface Launch {
  command: LaunchCommand;
  directory: string;
  resourceDirectory: string;
}
export interface PreparedLaunch {
  command: LaunchCommand;
  extraEnvironment?: Record<string, string> | undefined;
  cleanup?: (() => Promise<void>) | undefined;
}

export interface StatusAdapter {
  prepare(launch: Launch): Promise<PreparedLaunch>;
  createInterpreter(): StatusInterpreter;
}

export interface StatusInterpreter {
  accept(payload: Payload): Outcome;
  discardEvidence(): void;
  sessionId(): string | undefined;
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export const reporterCommand = (file: string, ...args: string[]) =>
  ['ELECTRON_RUN_AS_NODE=1', ...[process.execPath, join(__dirname, file), ...args].map(quote)].join(' ');
