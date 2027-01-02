import type { PanelType } from '#packages/panel-types/index';
import { isLiveRun, type Run } from '#packages/runs/domain';
import { isDispatchableType, type DispatchableType } from './dispatch-declarations';

export interface ProjectPanel {
  id: string;
  type: PanelType;
  run?: Pick<Run, 'state'>;
}

export type DispatchablePanel<P extends ProjectPanel> = P & { type: DispatchableType; run: NonNullable<P['run']> };

export const canReceiveDispatch = <P extends ProjectPanel>(panel: P): panel is DispatchablePanel<P> =>
  isLiveRun(panel.run) && isDispatchableType(panel.type);
