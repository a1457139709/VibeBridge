import type { DispatchRecordView } from '#packages/dispatch/domain';
import type { ForgeCapabilities, ForgePresentation, RepositoryReference } from '#packages/forge/domain';
import type { LaunchResult, Panel, PanelView } from '#packages/panels/domain';
import type { Layout } from '#packages/panels/layout';

export interface Project {
  id: string;
  name: string;
  directory: string;
  residentPanels: Panel[];
  layout: Layout | null;
}
export interface ProjectCreation {
  project: Project;
  launches: LaunchResult[];
}
export interface ProjectEditResult {
  project: Project;
  launches: LaunchResult[];
  error?: string;
}
export type ProjectView = Omit<Project, 'residentPanels'> & {
  residentPanels: PanelView[];
  ephemeralPanels: PanelView[];
  repository: RepositoryReference | null;
  forge: ForgePresentation;
  capabilities: ForgeCapabilities;
  dispatchRecords: DispatchRecordView[];
};
