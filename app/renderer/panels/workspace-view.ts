import type { ProjectView } from '#shared/project';
import type { Snapshot } from '#shared/snapshot';

export interface WorkspaceView {
  selected?: string | undefined;
  maximized?: string | undefined;
  expanded?: string | undefined;
  lastExpanded?: string | undefined;
}

export const hasEphemeralPanel = (project: ProjectView | undefined, id?: string) =>
  !!project?.ephemeralPanels.some(panel => panel.id === id);
export const hasResidentPanel = (project: ProjectView | undefined, id?: string) =>
  !!project?.residentPanels.some(panel => panel.id === id);
export const findFullAreaPanelId = (view: WorkspaceView) => view.expanded ?? view.maximized;
export const findInputPanelId = (view: WorkspaceView) => findFullAreaPanelId(view) ?? view.selected;

export function pruneView(project: ProjectView | undefined, view?: WorkspaceView): WorkspaceView {
  return {
    selected: hasResidentPanel(project, view?.selected) ? view?.selected : project?.residentPanels[0]?.id,
    maximized: hasResidentPanel(project, view?.maximized) ? view?.maximized : undefined,
    expanded: hasEphemeralPanel(project, view?.expanded) ? view?.expanded : undefined,
    lastExpanded: hasEphemeralPanel(project, view?.lastExpanded) ? view?.lastExpanded : undefined,
  };
}
export const isSameView = (a: WorkspaceView, b: WorkspaceView) =>
  a.selected === b.selected &&
  a.maximized === b.maximized &&
  a.expanded === b.expanded &&
  a.lastExpanded === b.lastExpanded;
export const expandView = (view: WorkspaceView, panelId: string): WorkspaceView => ({
  ...view,
  expanded: panelId,
  lastExpanded: panelId,
});

export function pruneViews(views: Record<string, WorkspaceView>, snapshot: Snapshot) {
  let changed = false;
  const valid: Record<string, WorkspaceView> = {};
  for (const [id, saved] of Object.entries(views)) {
    const project = snapshot.projects.find(item => item.id === id);
    if (!project) {
      changed = true;
      continue;
    }
    valid[id] = pruneView(project, saved);
    if (!isSameView(saved, valid[id])) changed = true;
  }
  return changed ? valid : views;
}
