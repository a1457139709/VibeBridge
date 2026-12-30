import { isLiveRun, type PanelView, type Run } from '#shared/model';
import { isDispatchableType, type DispatchableType } from './dispatch-declarations';

export type DispatchablePanel = PanelView & { type: DispatchableType; run: Run };

export const canReceiveDispatch = (panel: PanelView): panel is DispatchablePanel =>
  isLiveRun(panel.run) && isDispatchableType(panel.type);
