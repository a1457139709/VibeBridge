import { z } from 'zod';
import { itemNumberSchema } from './forge/forge';
import { panelTypes, type PanelType } from './panel-types';

export const dispatchTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('panel'), panelId: z.string() }),
  z.object({ kind: z.literal('new'), panelType: z.enum(panelTypes) }),
]);
export type DispatchTarget = z.infer<typeof dispatchTargetSchema>;

export const dispatchRequestSchema = z.object({
  issue: z.object({ number: itemNumberSchema, title: z.string() }),
  workflowId: z.string(),
  commandId: z.string(),
  target: dispatchTargetSchema,
  invertDelivery: z.boolean(),
});
export type DispatchRequest = z.infer<typeof dispatchRequestSchema>;

export interface DispatchLocation {
  projectId: string;
  panelId: string;
}

export interface DispatchRecordView {
  issueNumber: number;
  dispatchedAt: string;
  panelType: PanelType;
  skill: string;
  sessionId?: string | undefined;
  location: DispatchLocation | null;
}

export const latestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);
