const listProjectPanels = project => [...project.residentPanels, ...project.ephemeralPanels];
const panelViews = snapshot => snapshot.projects.flatMap(listProjectPanels);
const runsOf = snapshot => panelViews(snapshot).flatMap(panel => panel.run ?? []);
const listPanelRuns = snapshot =>
  panelViews(snapshot).flatMap(({ id: panelId, run }) => (run ? [{ ...run, panelId }] : []));
const storedProjects = snapshot =>
  snapshot.projects.map(({ ephemeralPanels, ...project }) => ({
    ...project,
    residentPanels: project.residentPanels.map(({ run, status, ...panel }) => panel),
  }));
const statusOf = (snapshot, runId) => panelViews(snapshot).find(panel => panel.run?.id === runId)?.status;
const showing = (snapshot, projectId, state) => {
  const project = snapshot.projects.find(project => project.id === projectId);
  return (project ? listProjectPanels(project) : []).flatMap(panel =>
    panel.status === state ? [[panel.id, panel.run.id]] : [],
  );
};
module.exports = { panelViews, listPanelRuns, runsOf, statusOf, showing, storedProjects };
