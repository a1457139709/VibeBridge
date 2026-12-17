import { randomUUID } from 'node:crypto';
import { message, nestedMessage } from '../../shared/messages';
import {
  arrange,
  removeFromLayout,
  parseLayout,
  parseLayoutStructure,
  layoutPanelIds,
  panelPath,
  projectPanels,
  panelLimitReached,
  type LaunchResult,
  type Layout,
  type Panel,
  type PanelCreation,
  type PanelView,
  type Project,
  type Settings,
} from '../../shared/model';
import { launchArguments, panelTypes, type PanelType } from '../../shared/panel-types';
import type { ProjectStore } from '../persistence/storage';
import type { RunSupervision } from '../runs/run-supervision';
import type { DispatchPanels } from '../dispatch';

interface ProjectPanelsDependencies {
  store: Pick<ProjectStore, 'saveProject'>;
  supervision: RunSupervision;
  launchCommands: () => Settings['launchCommands'];
  changed: () => void;
}

export class ProjectPanels {
  private startedProjects = new Set<string>();
  private ephemeralPanelsByProject = new Map<string, Panel[]>();
  constructor(private dependencies: ProjectPanelsDependencies) {}
  view(project: Project): { residentPanels: PanelView[]; ephemeralPanels: PanelView[] } {
    const view = (panel: Panel) => this.dependencies.supervision.toPanelView(panel);
    return {
      residentPanels: project.residentPanels.map(view),
      ephemeralPanels: this.ephemeralPanelsOf(project.id).map(view),
    };
  }
  all(project: Project) {
    return projectPanels({
      residentPanels: project.residentPanels,
      ephemeralPanels: this.ephemeralPanelsOf(project.id),
    });
  }
  private ephemeralPanelsOf(projectId: string) {
    return this.ephemeralPanelsByProject.get(projectId) ?? [];
  }
  private startPanel(project: Project, panel: Panel, initialInstruction?: string) {
    const command = this.dependencies.launchCommands()[panel.type];
    return this.dependencies.supervision.start(project, panel, {
      ...command,
      args: launchArguments(panel.type, command.args, initialInstruction),
    });
  }
  async startOnFirstOpen(project: Project): Promise<LaunchResult[]> {
    if (this.startedProjects.has(project.id)) return [];
    this.startedProjects.add(project.id);
    const launches: LaunchResult[] = [];
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return launches;
  }
  async withdraw(project: Project, launches: LaunchResult[]) {
    const panelIds = launches.filter(launch => launch.outcome === 'failed').map(launch => launch.run.panelId);
    if (panelIds.length) await this.removePanels(project, panelIds);
  }
  async restart(project: Project): Promise<{ launches: LaunchResult[]; error?: string }> {
    const launches: LaunchResult[] = [];
    if (!this.startedProjects.has(project.id)) return { launches };
    const failures = await this.dependencies.supervision.stopPanels(project.residentPanels);
    if (failures.length)
      return { launches, error: message('projectRestartFailed', { reasons: failures.map(nestedMessage) }) };
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return { launches };
  }
  async arrangeIfUnlaid(project: Project, defaultLayout: Settings['defaultLayout']) {
    if (!project.layout && project.residentPanels.length) {
      project.layout = arrange(
        project.residentPanels.map(panel => panel.id),
        defaultLayout,
      );
      await this.dependencies.store.saveProject(project);
    }
  }
  async add(project: Project, panelType: PanelType, initialInstruction?: string): Promise<PanelCreation> {
    if (!panelTypes.includes(panelType)) throw new Error(message('panelTypeInvalid'));
    const ephemeralPanels = this.ephemeralPanelsOf(project.id);
    if (panelLimitReached({ residentPanels: project.residentPanels, ephemeralPanels }))
      throw new Error(message('panelLimit'));
    const panel = { id: randomUUID(), type: panelType };
    this.ephemeralPanelsByProject.set(project.id, [...ephemeralPanels, panel]);
    this.dependencies.changed();
    const launch = await this.startPanel(project, panel, initialInstruction);
    if (launch.outcome === 'failed') this.removeEphemeralPanel(project.id, panel.id);
    return { panel: structuredClone(panel), launch };
  }
  createDispatchPanels(project: Project): DispatchPanels {
    return {
      panel: id => {
        const panel = this.all(project).find(panel => panel.id === id);
        return panel && this.dependencies.supervision.toPanelView(panel);
      },
      add: (panelType, initialInstruction) => this.add(project, panelType, initialInstruction),
    };
  }
  async close(project: Project, panelId: string) {
    if (!this.all(project).some(p => p.id === panelId)) throw new Error(message('panelMissing'));
    await this.dependencies.supervision.stopPanel(panelId);
    await this.remove(project, panelId);
  }
  async remove(project: Project, panelId: string) {
    if (this.ephemeralPanelsOf(project.id).some(panel => panel.id === panelId))
      this.removeEphemeralPanel(project.id, panelId);
    else await this.removePanels(project, [panelId]);
  }
  private removeEphemeralPanel(projectId: string, panelId: string) {
    this.ephemeralPanelsByProject.set(
      projectId,
      this.ephemeralPanelsOf(projectId).filter(panel => panel.id !== panelId),
    );
    this.dependencies.supervision.releasePanels([panelId]);
    this.dependencies.changed();
  }
  private async removePanels(project: Project, panelIds: string[]) {
    const next = {
      ...project,
      residentPanels: project.residentPanels.filter(p => !panelIds.includes(p.id)),
      layout: panelIds.reduce((layout, id) => removeFromLayout(layout, id), project.layout),
    };
    await this.dependencies.store.saveProject(next);
    Object.assign(project, next);
    this.dependencies.supervision.releasePanels(panelIds);
    this.dependencies.changed();
  }
  async place(project: Project, panelId: string, layout: Layout) {
    const panel = this.ephemeralPanelsOf(project.id).find(p => p.id === panelId);
    if (!panel) throw new Error(message('panelMissing'));
    const structure = parseLayoutStructure(layout);
    const placed = layoutPanelIds(structure);
    const replaced = project.residentPanels.filter(resident => !placed.includes(resident.id));
    const takesReplacedPosition =
      replaced.length === 1 &&
      String(panelPath(structure, panelId)) === String(panelPath(project.layout, replaced[0].id));
    if (replaced.length > 1 || (replaced.length === 1 && !takesReplacedPosition))
      throw new Error(message('layoutMismatch'));
    const residentPanels = [...project.residentPanels.filter(resident => !replaced.includes(resident)), panel];
    await this.changeResidency(
      project,
      { ...project, residentPanels, layout: parseLayout(structure, residentPanels) },
      [...this.ephemeralPanelsOf(project.id).filter(p => p !== panel), ...replaced],
    );
  }
  async toTray(project: Project, panelId: string) {
    const panel = project.residentPanels.find(p => p.id === panelId);
    if (!panel) throw new Error(message('panelMissing'));
    await this.changeResidency(
      project,
      {
        ...project,
        residentPanels: project.residentPanels.filter(p => p !== panel),
        layout: removeFromLayout(project.layout, panelId),
      },
      [...this.ephemeralPanelsOf(project.id), panel],
    );
  }
  private async changeResidency(project: Project, next: Project, ephemeralPanels: Panel[]) {
    await this.dependencies.store.saveProject(next);
    Object.assign(project, next);
    this.ephemeralPanelsByProject.set(project.id, ephemeralPanels);
    this.dependencies.changed();
  }
  async saveLayout(project: Project, layout: Layout | null) {
    project.layout = parseLayout(layout, project.residentPanels);
    this.dependencies.changed();
    await this.dependencies.store.saveProject(project);
  }
  stop(project: Project) {
    return this.dependencies.supervision.stopPanels(this.all(project));
  }
  forget(project: Project) {
    this.dependencies.supervision.releasePanels(this.all(project).map(panel => panel.id));
    this.ephemeralPanelsByProject.delete(project.id);
    this.startedProjects.delete(project.id);
  }
}
