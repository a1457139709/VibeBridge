import type { PanelType } from '../../panel-types/contract';
import type { Run } from '../../runs/contract';
import type { ProcessingState } from '../../agent-status/contract';
import type { ForgePresentation, RepositoryReference } from '../../forge/contract';
import type { Sidebar, SidebarPreferences } from '../../sidebars/contract';

export interface NavigationPanel {
  id: string;
  type: PanelType;
  run?: Run;
  status?: ProcessingState | undefined;
}
export interface NavigationProject {
  id: string;
  name: string;
  directory: string;
  residentPanels: NavigationPanel[];
  ephemeralPanels: NavigationPanel[];
  repository: RepositoryReference | null;
  forge: Pick<ForgePresentation, 'name'>;
}
export interface NavigationSnapshot<P extends NavigationProject> extends Record<Sidebar, SidebarPreferences> {
  projects: P[];
  activeProjectId: string | null;
}
