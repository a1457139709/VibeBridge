import type { Panel, Project } from './packages/projects/contract';
import type { Sidebar, SidebarPreferences } from './packages/sidebars/contract';
import type { Run, RunEvent } from './packages/runs/contract';
import type { ProcessingState } from './packages/agent-status/contract';
import type { Settings, SettingsIssue } from './packages/settings/contract';
import type { ForgeCapabilities, ForgePresentation, RepositoryReference } from './packages/forge/contract';
import type { DispatchRecordView } from './packages/dispatch/contract';
import type { ForgeSidebarEvent } from './packages/forge-sidebar/contract';

export type PanelView = Panel & { run?: Run; status?: ProcessingState | undefined };
export type ProjectView = Omit<Project, 'residentPanels'> & {
  residentPanels: PanelView[];
  ephemeralPanels: PanelView[];
  repository: RepositoryReference | null;
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
  dispatches: DispatchRecordView[];
};
export interface Snapshot extends Record<Sidebar, SidebarPreferences> {
  projects: ProjectView[];
  activeProjectId: string | null;
  settings: Settings;
  settingsConflicts: SettingsIssue[];
  errors: string[];
}
export type WorkbenchEvent =
  | RunEvent
  | { kind: 'snapshot'; snapshot: Snapshot }
  | { kind: 'error'; message: string }
  | ForgeSidebarEvent;
