import { z } from 'zod';

export const runStateSchema = z.enum(['running', 'starting', 'failed', 'stopped']);
export type RunState = z.infer<typeof runStateSchema>;
export const RunState = runStateSchema.enum;
export interface Run {
  id: string;
  projectId: string;
  panelId: string;
  state: RunState;
  pid?: number | undefined;
  title?: string;
}
export const isLiveRun = (run?: Pick<Run, 'state'>) => run?.state === 'running' || run?.state === 'starting';
