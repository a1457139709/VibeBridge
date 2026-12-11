import { z } from 'zod';
import { itemNumberSchema } from './forge/forge';
import { dispatchableTypeSchema, isDispatchableType, type DispatchableType } from './panel-types';
import { isLiveRun, type PanelView, type Run } from './model';
import type { DispatchPanelKind } from './dispatch-panel-kind';

const receivingPanelSchemas = {
  existing: z.object({ kind: z.literal('existing'), panelId: z.string() }),
  new: z.object({ kind: z.literal('new'), panelType: dispatchableTypeSchema }),
} satisfies { [Kind in DispatchPanelKind]: z.ZodType<{ kind: Kind }> };
export const receivingPanelSchema = z.discriminatedUnion('kind', [
  receivingPanelSchemas.existing,
  receivingPanelSchemas.new,
]);
export type ReceivingPanel = z.infer<typeof receivingPanelSchema>;

export const dispatchRequestSchema = z.object({
  issue: z.object({ number: itemNumberSchema, title: z.string() }),
  workflowId: z.string(),
  commandId: z.string(),
  receivingPanel: receivingPanelSchema,
  invertMethod: z.boolean(),
});
export type DispatchRequest = z.infer<typeof dispatchRequestSchema>;

export type DispatchablePanel = PanelView & { type: DispatchableType; run: Run };

export const canReceiveDispatch = (panel: PanelView): panel is DispatchablePanel =>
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

export const latestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);
