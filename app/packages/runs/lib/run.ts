import { z } from 'zod';

export const runStateSchema = z.enum(['running', 'starting', 'failed', 'stopped']);
export type RunState = z.infer<typeof runStateSchema>;
export const RunState = runStateSchema.enum;
export interface Run {
  id: string;
  state: RunState;
  pid?: number | undefined;
  title?: string;
}
export const isLiveRun = (run?: Pick<Run, 'state'>) => run?.state === 'running' || run?.state === 'starting';

export type RunLaunch =
  | { outcome: 'started'; run: Run }
  | { outcome: 'failed'; run: Run }
  | { outcome: 'unconfirmed'; run: Run; reason: string };
export type InputAcceptance = { kind: 'refused' } | { kind: 'accepted'; completionPromise: Promise<void> };
export type CommandCheck = { available: true; path: string } | { available: false; message: string };
export const terminalSizeSchema = z.object({ cols: z.number(), rows: z.number() });
export type TerminalSize = z.infer<typeof terminalSizeSchema>;
export type RunEvent =
  | { kind: 'started'; run: Run }
  | { kind: 'output'; runId: string; data: string }
  | { kind: 'exit'; runId: string };
