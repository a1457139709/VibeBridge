import type { ProcessingState } from '#packages/agent-status/processing-state';
import type { PanelType } from '#packages/panel-types/index';
import type { Run, RunLaunch } from '#packages/runs/domain';

export interface Panel {
  id: string;
  type: PanelType;
}
export type LaunchResult = RunLaunch & { panelId: string; panelType: PanelType };
export interface PanelCreation {
  panel: Panel;
  launch: LaunchResult;
}
export type PanelView = Panel & { run?: Run; status?: ProcessingState | undefined };

export const panelLimit = 10;
export const listProjectPanels = <P extends Panel>({
  residentPanels,
  ephemeralPanels,
}: {
  residentPanels: P[];
  ephemeralPanels: P[];
}) => [...residentPanels, ...ephemeralPanels];
export const isPanelLimitReached = (project: { residentPanels: Panel[]; ephemeralPanels: Panel[] }) =>
  listProjectPanels(project).length >= panelLimit;
