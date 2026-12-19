import type { ProjectView, Snapshot } from '../../snapshot';

export interface View {
  selected?: string | undefined;
  maximized?: string | undefined;
  expanded?: string | undefined;
  lastExpanded?: string | undefined;
}
export type ViewAction = 'select' | 'focus' | 'toggleMaximize' | 'expand' | 'collapse';
export const isEphemeral = (project: ProjectView | undefined, id?: string) =>
  !!project?.ephemeralPanels.some(panel => panel.id === id);
export const isResident = (project: ProjectView | undefined, id?: string) =>
  !!project?.residentPanels.some(panel => panel.id === id);
export function pruneView(project: ProjectView | undefined, view?: View): View {
  return {
    selected: isResident(project, view?.selected) ? view?.selected : project?.residentPanels[0]?.id,
    maximized: isResident(project, view?.maximized) ? view?.maximized : undefined,
    expanded: isEphemeral(project, view?.expanded) ? view?.expanded : undefined,
    lastExpanded: isEphemeral(project, view?.lastExpanded) ? view?.lastExpanded : undefined,
  };
}
export const isSameView = (a: View, b: View) =>
  a.selected === b.selected &&
  a.maximized === b.maximized &&
  a.expanded === b.expanded &&
  a.lastExpanded === b.lastExpanded;
export const expandView = (view: View, panelId: string): View => ({
  ...view,
  expanded: panelId,
  lastExpanded: panelId,
});

type ViewChange = (previous: View, panelId: string) => View | undefined;
const ignored: ViewChange = () => undefined;
const selectResident: ViewChange = (previous, panelId) => ({ ...previous, selected: panelId });
export const viewAfter: Record<ViewAction, { ephemeral: ViewChange; resident: ViewChange }> = {
  select: { ephemeral: previous => previous, resident: selectResident },
  focus: { ephemeral: previous => previous, resident: selectResident },
  toggleMaximize: {
    ephemeral: ignored,
    resident: (previous, panelId) =>
      previous.expanded
        ? undefined
        : { ...previous, selected: panelId, maximized: previous.maximized === panelId ? undefined : panelId },
  },
  expand: { ephemeral: expandView, resident: ignored },
  collapse: {
    ephemeral: (previous, panelId) =>
      previous.expanded === panelId ? { ...previous, expanded: undefined } : undefined,
    resident: ignored,
  },
};

export function pruneViews(views: Record<string, View>, snapshot: Snapshot) {
  let changed = false;
  const valid: Record<string, View> = {};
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
