import type { Layout } from '../../layout/contract';
import type { PanelType } from '../../panel-types/contract';
import type { Run } from '../../runs/contract';
import type { ProcessingState } from '../../agent-status/contract';
import type { Language } from '../../localization/localization';

export interface Panel {
  id: string;
  type: PanelType;
  run?: Run;
  status?: ProcessingState | undefined;
}
export interface Project {
  id: string;
  layout: Layout | null;
  residentPanels: Panel[];
  ephemeralPanels: Panel[];
}
export interface WorkspaceSnapshot {
  projects: Project[];
  activeProjectId: string | null;
  settings: { language: Language };
}
export const listProjectPanels = ({ residentPanels, ephemeralPanels }: Project) => [
  ...residentPanels,
  ...ephemeralPanels,
];
