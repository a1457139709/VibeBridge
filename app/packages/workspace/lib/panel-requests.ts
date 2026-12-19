import type { Layout } from '../../layout/contract';
import type { LaunchResult, PanelType } from '../../panel-types/contract';

export interface PanelRequests {
  addPanel(projectId: string, type: PanelType): Promise<{ panel: { id: string }; launch: LaunchResult<unknown> }>;
  closePanel(projectId: string, panelId: string): Promise<void>;
  placeInLayout(projectId: string, placement: { panelId: string; layout: Layout }): Promise<void>;
  moveToTray(projectId: string, panelId: string): Promise<void>;
  saveLayout(projectId: string, layout: Layout | null): Promise<void>;
}
