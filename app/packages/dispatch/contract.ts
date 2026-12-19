import { z } from 'zod';
import { buildReply, type ClientOf, type RequestTable } from '../kit/request-table';
import { itemNumberSchema } from '../forge/contract';
import { dispatchableTypeSchema, type DispatchableType, type DispatchMethod } from '../panel-types/contract';

export {
  buildDefaultSettingsByWorkflow,
  buildWorkflowsSettingSchema,
  workflows,
  workflowsById,
  workflowsPatchSchema,
  type SettingsByWorkflow,
  type WorkflowSettings,
} from './lib/workflows';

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

export const dispatchRequests = {
  dispatch: {
    arguments: z.tuple([z.string(), dispatchRequestSchema]),
    reply: buildReply<{ method: DispatchMethod; panelId: string }>(),
  },
} satisfies RequestTable;
export type DispatchClient = ClientOf<typeof dispatchRequests>;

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
