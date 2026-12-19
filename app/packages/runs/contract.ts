import { z } from 'zod';
import { buildReply, noReply, type ClientOf, type RequestTable } from '../kit/request-table';
import { RunState } from '../terminal/contract';

export interface Run {
  id: string;
  projectId: string;
  panelId: string;
  state: RunState;
  pid?: number | undefined;
  title?: string;
}
export const isLiveRun = (run?: Run) => run?.state === RunState.running || run?.state === RunState.starting;
export const terminalSizeSchema = z.object({ cols: z.number(), rows: z.number() });
export type TerminalSize = z.infer<typeof terminalSizeSchema>;
export type TerminalEvent =
  | { kind: 'title'; runId: string; title: string }
  | { kind: 'output'; runId: string; data: string }
  | { kind: 'started'; run: Run }
  | { kind: 'stopping'; runId: string }
  | { kind: 'exit'; runId: string };
export type RunEvent = Extract<TerminalEvent, { kind: 'started' | 'output' | 'exit' }>;

const runId = z.string();
export const runRequests = {
  sendInput: { arguments: z.tuple([runId, z.string()]), reply: buildReply<void>() },
  resizeRun: { arguments: z.tuple([runId, terminalSizeSchema]), reply: buildReply<void>() },
  acknowledgeOutput: { arguments: z.tuple([runId, z.number()]), reply: noReply },
} satisfies RequestTable;
export type RunsClient = ClientOf<typeof runRequests>;
