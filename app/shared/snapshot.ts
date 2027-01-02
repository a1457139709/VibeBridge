import type { ForgeSidebarEvent } from '#packages/forge-sidebar/protocol';
import type { RunEvent } from '#packages/runs/domain';
import type { Settings, SettingsProblem } from '#packages/settings/domain';
import type { Sidebar, SidebarPreferences } from '#packages/sidebars/domain';
import type { ProjectView } from './project';

export interface Snapshot extends Record<Sidebar, SidebarPreferences> {
  projects: ProjectView[];
  activeProjectId: string | null;
  settings: Settings;
  settingsConflicts: SettingsProblem[];
  errors: string[];
}
export type WorkbenchEvent =
  | RunEvent
  | { kind: 'snapshot'; snapshot: Snapshot }
  | { kind: 'error'; message: string }
  | ForgeSidebarEvent;
