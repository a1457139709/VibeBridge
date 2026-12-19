import { isDispatchableType, type DispatchableType, type PanelType } from '../../panel-types/contract';
import { isLiveRun, type Run } from '../../runs/contract';
import type { ProcessingState } from '../../agent-status/contract';

export interface ProjectPanel {
  id: string;
  type: PanelType;
  run?: Run | undefined;
  status?: ProcessingState | undefined;
}

export interface DispatchProject {
  id: string;
  residentPanels: ProjectPanel[];
  ephemeralPanels: ProjectPanel[];
}

export type DispatchablePanel = ProjectPanel & { type: DispatchableType; run: Run };

export const canReceiveDispatch = (panel: ProjectPanel): panel is DispatchablePanel =>
  isLiveRun(panel.run) && isDispatchableType(panel.type);

export const listProjectPanels = <P>({
  residentPanels,
  ephemeralPanels,
}: {
  residentPanels: P[];
  ephemeralPanels: P[];
}) => [...residentPanels, ...ephemeralPanels];
