import { z } from 'zod';

export const attentionStateSchema = z.enum(['needs-input', 'done', 'error']);
export type AttentionState = z.infer<typeof attentionStateSchema>;
export const AttentionState = attentionStateSchema.enum;
export type ProcessingState = 'ready' | 'busy' | AttentionState;

export interface ReportingContext {
  url: string;
  runId: string;
  agent: string;
  token: string;
}
