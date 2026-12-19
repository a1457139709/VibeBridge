import type { Project } from '../../app/packages/projects/contract';
import type { Run } from '../../app/packages/runs/contract';
import type { PanelView, ProjectView, Snapshot } from '../../app/snapshot';
import type { ProcessingState } from '../../app/packages/agent-status/contract';

const listProjectPanels = (project: ProjectView): PanelView[] => [
  ...project.residentPanels,
  ...project.ephemeralPanels,
];
export const panelViews = (snapshot: Snapshot): PanelView[] => snapshot.projects.flatMap(listProjectPanels);
export const runsOf = (snapshot: Snapshot): Run[] => panelViews(snapshot).flatMap(panel => panel.run ?? []);
export const statusOf = (snapshot: Snapshot, runId: string) =>
  panelViews(snapshot).find(panel => panel.run?.id === runId)?.status;
export const showing = (snapshot: Snapshot, projectId: string, state: ProcessingState) => {
  const project = snapshot.projects.find(project => project.id === projectId);
  return (project ? listProjectPanels(project) : []).flatMap(panel =>
    panel.status === state && panel.run ? [[panel.id, panel.run.id]] : [],
  );
};
export const storedProjects = (snapshot: Snapshot): Project[] =>
  snapshot.projects.map(
    ({
      ephemeralPanels: _ephemeralPanels,
      repository: _repository,
      forge: _forge,
      capabilities: _capabilities,
      dispatches: _dispatches,
      ...project
    }) => ({
      ...project,
      residentPanels: project.residentPanels.map(({ run: _run, status: _status, ...panel }) => panel),
    }),
  );
