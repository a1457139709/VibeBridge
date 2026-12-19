import { randomUUID } from 'node:crypto';
import { encodeMessage, toNestedMessage } from '../../packages/localization/messages';
import {
  listProjectPanels,
  isPanelLimitReached,
  type Panel,
  type PanelCreation,
  type Project,
} from '../../shared/model';
import { type Run } from '../../packages/runs/contract';
import {
  arrangePanels,
  removePanelFromLayout,
  parseLayout,
  parseLayoutStructure,
  listLayoutPanelIds,
  findPanelPath,
  type DefaultLayout,
  type Layout,
} from '../../packages/layout/contract';
import type { PanelView } from '../../snapshot';
import {
  buildLaunchArguments,
  panelTypes,
  type LaunchCommand,
  type LaunchResult,
  type PanelType,
} from '../../packages/panel-types/contract';
import type { Database } from '../../packages/persistence/main';
import { buildSaveProjectStatements } from './project-storage';
import type { RunSupervision } from '../../packages/runs/main';
import type { ProjectPanelAccess } from '../../packages/dispatch/main';

interface ProjectPanelsDependencies {
  database: Pick<Database, 'write'>;
  supervision: RunSupervision;
  launchCommands: () => Record<PanelType, LaunchCommand>;
  changed: () => void;
}

export class ProjectPanels {
  private startedProjects = new Set<string>();
  private ephemeralPanelsByProject = new Map<string, Panel[]>();
  constructor(private dependencies: ProjectPanelsDependencies) {}
  toPanelViews(project: Project): { residentPanels: PanelView[]; ephemeralPanels: PanelView[] } {
    const view = (panel: Panel) => this.dependencies.supervision.toPanelView(panel);
    return {
      residentPanels: project.residentPanels.map(view),
      ephemeralPanels: this.listEphemeralPanels(project.id).map(view),
    };
  }
  listPanels(project: Project) {
    return listProjectPanels({
      residentPanels: project.residentPanels,
      ephemeralPanels: this.listEphemeralPanels(project.id),
    });
  }
  private listEphemeralPanels(projectId: string) {
    return this.ephemeralPanelsByProject.get(projectId) ?? [];
  }
  private startPanel(project: Project, panel: Panel, initialInstruction?: string) {
    const command = this.dependencies.launchCommands()[panel.type];
    return this.dependencies.supervision.start(project, panel, {
      ...command,
      args: buildLaunchArguments(panel.type, command.args, initialInstruction),
    });
  }
  async startResidentPanelsOnce(project: Project): Promise<LaunchResult<Run>[]> {
    if (this.startedProjects.has(project.id)) return [];
    this.startedProjects.add(project.id);
    const launches: LaunchResult<Run>[] = [];
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return launches;
  }
  async withdrawFailedPanels(project: Project, launches: LaunchResult<Run>[]) {
    const panelIds = launches.filter(launch => launch.outcome === 'failed').map(launch => launch.run.panelId);
    if (panelIds.length) await this.removeResidentPanels(project, panelIds);
  }
  async restartResidentPanels(project: Project): Promise<{ launches: LaunchResult<Run>[]; error?: string }> {
    const launches: LaunchResult<Run>[] = [];
    if (!this.startedProjects.has(project.id)) return { launches };
    const failures = await this.dependencies.supervision.stopPanels(project.residentPanels);
    if (failures.length)
      return { launches, error: encodeMessage('projectRestartFailed', { reasons: failures.map(toNestedMessage) }) };
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return { launches };
  }
  async arrangeMissingLayout(project: Project, defaultLayout: DefaultLayout) {
    if (!project.layout && project.residentPanels.length) {
      const layout = arrangePanels(
        project.residentPanels.map(panel => panel.id),
        defaultLayout,
      );
      await this.saveProject({ ...project, layout });
      project.layout = layout;
    }
  }
  async addPanel(project: Project, panelType: PanelType, initialInstruction?: string): Promise<PanelCreation> {
    if (!panelTypes.includes(panelType)) throw new Error(encodeMessage('panelTypeInvalid'));
    const ephemeralPanels = this.listEphemeralPanels(project.id);
    if (isPanelLimitReached({ residentPanels: project.residentPanels, ephemeralPanels }))
      throw new Error(encodeMessage('panelLimit'));
    const panel = { id: randomUUID(), type: panelType };
    this.ephemeralPanelsByProject.set(project.id, [...ephemeralPanels, panel]);
    this.dependencies.changed();
    const launch = await this.startPanel(project, panel, initialInstruction);
    if (launch.outcome === 'failed') this.removeEphemeralPanel(project.id, panel.id);
    return { panel: structuredClone(panel), launch };
  }
  createProjectPanelAccess(project: Project): ProjectPanelAccess {
    return {
      findPanel: id => {
        const panel = this.listPanels(project).find(panel => panel.id === id);
        return panel && this.dependencies.supervision.toPanelView(panel);
      },
      addPanel: (panelType, initialInstruction) => this.addPanel(project, panelType, initialInstruction),
    };
  }
  async closePanel(project: Project, panelId: string) {
    if (!this.listPanels(project).some(p => p.id === panelId)) throw new Error(encodeMessage('panelMissing'));
    await this.dependencies.supervision.stopPanel(panelId);
    await this.removePanel(project, panelId);
  }
  async removePanel(project: Project, panelId: string) {
    if (this.listEphemeralPanels(project.id).some(panel => panel.id === panelId))
      this.removeEphemeralPanel(project.id, panelId);
    else await this.removeResidentPanels(project, [panelId]);
  }
  private removeEphemeralPanel(projectId: string, panelId: string) {
    this.ephemeralPanelsByProject.set(
      projectId,
      this.listEphemeralPanels(projectId).filter(panel => panel.id !== panelId),
    );
    this.dependencies.supervision.discardPanelRuns([panelId]);
    this.dependencies.changed();
  }
  private async removeResidentPanels(project: Project, panelIds: string[]) {
    const next = {
      ...project,
      residentPanels: project.residentPanels.filter(p => !panelIds.includes(p.id)),
      layout: panelIds.reduce((layout, id) => removePanelFromLayout(layout, id), project.layout),
    };
    await this.saveProject(next);
    Object.assign(project, next);
    this.dependencies.supervision.discardPanelRuns(panelIds);
    this.dependencies.changed();
  }
  async placeInLayout(project: Project, panelId: string, layout: Layout) {
    const panel = this.listEphemeralPanels(project.id).find(p => p.id === panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    const structure = parseLayoutStructure(layout);
    const placed = listLayoutPanelIds(structure);
    const replaced = project.residentPanels.filter(resident => !placed.includes(resident.id));
    const takesReplacedPosition =
      replaced.length === 1 &&
      String(findPanelPath(structure, panelId)) === String(findPanelPath(project.layout, replaced[0].id));
    if (replaced.length > 1 || (replaced.length === 1 && !takesReplacedPosition))
      throw new Error(encodeMessage('layoutMismatch'));
    const residentPanels = [...project.residentPanels.filter(resident => !replaced.includes(resident)), panel];
    await this.changeResidency(
      project,
      { ...project, residentPanels, layout: parseLayout(structure, residentPanels) },
      [...this.listEphemeralPanels(project.id).filter(p => p !== panel), ...replaced],
    );
  }
  async moveToTray(project: Project, panelId: string) {
    const panel = project.residentPanels.find(p => p.id === panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    await this.changeResidency(
      project,
      {
        ...project,
        residentPanels: project.residentPanels.filter(p => p !== panel),
        layout: removePanelFromLayout(project.layout, panelId),
      },
      [...this.listEphemeralPanels(project.id), panel],
    );
  }
  private async changeResidency(project: Project, next: Project, ephemeralPanels: Panel[]) {
    await this.saveProject(next);
    Object.assign(project, next);
    this.ephemeralPanelsByProject.set(project.id, ephemeralPanels);
    this.dependencies.changed();
  }
  async saveLayout(project: Project, layout: Layout | null) {
    const parsed = parseLayout(layout, project.residentPanels);
    await this.saveProject({ ...project, layout: parsed });
    project.layout = parsed;
    this.dependencies.changed();
  }
  private saveProject(project: Project) {
    return this.dependencies.database.write(buildSaveProjectStatements(project));
  }
  stopProjectPanels(project: Project) {
    return this.dependencies.supervision.stopPanels(this.listPanels(project));
  }
  discardProjectPanels(project: Project) {
    this.dependencies.supervision.discardPanelRuns(this.listPanels(project).map(panel => panel.id));
    this.ephemeralPanelsByProject.delete(project.id);
    this.startedProjects.delete(project.id);
  }
}
