import { z } from 'zod';

export const runStateSchema = z.enum(['running', 'starting', 'failed', 'stopped']);
export type RunState = z.infer<typeof runStateSchema>;
export const RunState = runStateSchema.enum;
