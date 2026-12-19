import { z } from 'zod';
import { itemNumberSchema } from '../packages/forge/contract';
import { dispatchableTypeSchema, isDispatchableType, type DispatchableType } from '../packages/panel-types/contract';
import type { Panel } from './model';
import { isLiveRun, type Run } from '../packages/runs/contract';

export const dispatchPanelSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), panelId: z.string() }),
  z.object({ kind: z.literal('new'), panelType: dispatchableTypeSchema }),
]);
export type DispatchPanel = z.infer<typeof dispatchPanelSchema>;
export type DispatchPanelKind = DispatchPanel['kind'];

export const dispatchRequestSchema = z.object({
  issue: z.object({ number: itemNumberSchema, title: z.string() }),
  workflowId: z.string(),
  commandId: z.string(),
  dispatchPanel: dispatchPanelSchema,
  invertMethod: z.boolean(),
});
export type DispatchRequest = z.infer<typeof dispatchRequestSchema>;

export type DispatchablePanel = Panel & { type: DispatchableType; run: Run };

export const canReceiveDispatch = (panel: Panel & { run?: Run | undefined }): panel is DispatchablePanel =>
  isLiveRun(panel.run) && isDispatchableType(panel.type);

export interface DispatchLocation {
  projectId: string;
  panelId: string;
}

export interface DispatchRecordView {
  issueNumber: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  sessionId?: string | undefined;
  location: DispatchLocation | null;
}

export const findLatestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);
