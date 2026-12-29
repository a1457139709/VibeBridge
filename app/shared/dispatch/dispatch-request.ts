import { z } from 'zod';
import { itemNumberSchema } from '#packages/forge/domain';
import { dispatchableTypeSchema, isDispatchableType, type DispatchableType } from './dispatch-declarations';
import { isLiveRun, type PanelView, type Run } from '../model';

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

export type DispatchablePanel = PanelView & { type: DispatchableType; run: Run };

export const canReceiveDispatch = (panel: PanelView): panel is DispatchablePanel =>
  isLiveRun(panel.run) && isDispatchableType(panel.type);
