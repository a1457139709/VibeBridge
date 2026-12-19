import type { Panel, Project, Run, Settings, TerminalEvent } from './shared/model';
import type { Sidebar, SidebarPreferences } from './packages/sidebars/contract';
import type { ProcessingState } from './packages/agent-status/contract';
import type { SettingsIssue } from './shared/settings/settings';
import type { ForgeCapabilities, ForgePresentation, RepositoryReference } from './packages/forge/contract';
import type { DispatchRecordView } from './shared/dispatch';
import type { ForgeSidebarEvent } from './shared/forge/sidebar-data';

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
  | Extract<TerminalEvent, { kind: 'started' | 'output' | 'exit' }>
  | { kind: 'snapshot'; snapshot: Snapshot }
  | { kind: 'error'; message: string }
  | ForgeSidebarEvent;
