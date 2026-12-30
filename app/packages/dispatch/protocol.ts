import { z } from 'zod';
import { itemNumberSchema } from '#packages/forge/domain';
import { dispatchableTypeSchema, type DispatchableType } from './lib/dispatch-declarations';

const dispatchPanelSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), panelId: z.string() }),
  z.object({ kind: z.literal('new'), panelType: dispatchableTypeSchema }),
]);
export type DispatchPanel = z.infer<typeof dispatchPanelSchema>;

export const dispatchRequestSchema = z.object({
  issue: z.object({ number: itemNumberSchema, title: z.string() }),
  workflowId: z.string(),
  commandId: z.string(),
  dispatchPanel: dispatchPanelSchema,
  invertMethod: z.boolean(),
});
export type DispatchRequest = z.infer<typeof dispatchRequestSchema>;

export interface DispatchRecordView {
  issueNumber: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  sessionId?: string | undefined;
  location: { projectId: string; panelId: string } | null;
}

export const findLatestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);
