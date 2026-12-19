import { join } from 'node:path';
import type { LaunchCommand } from '../../packages/panel-types/contract';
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
  addStatusReporter(launch: Launch): Promise<PreparedLaunch>;
  createInterpreter(): StatusInterpreter;
}

export interface StatusInterpreter {
  interpretFact(payload: Payload): Outcome;
  clearOutcomeState(): void;
  findSessionId(): string | undefined;
}

const quoteShellArgument = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export const buildReporterCommand = (file: string, ...args: string[]) =>
  ['ELECTRON_RUN_AS_NODE=1', ...[process.execPath, join(__dirname, file), ...args].map(quoteShellArgument)].join(' ');
