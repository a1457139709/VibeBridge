import { randomUUID } from 'node:crypto';
import { encodeMessage, toNestedMessage } from '#shared/messages';
import {
  arrangePanels,
  removePanelFromLayout,
  parseLayout,
  parseLayoutStructure,
  listLayoutPanelIds,
  findPanelPath,
  listProjectPanels,
  isPanelLimitReached,
  type LaunchResult,
  type Layout,
  type Panel,
  type PanelCreation,
  type PanelView,
  type Project,
  type Settings,
} from '#shared/model';
import { buildLaunchArguments, panelTypes, type PanelType } from '#shared/panel-types';
import type { Database } from '#packages/persistence/index';
import type { PendingWrite } from './pending-write';
import { buildDeleteProjectPanelsStatement, buildSaveProjectStatements } from './project-storage';
import type { RunSupervision } from '../runs/run-supervision';

interface ProjectPanelsDependencies {
  database: Pick<Database, 'write'>;
  supervision: RunSupervision;
  readLaunchCommands: () => Settings['launchCommands'];
  onChanged: () => void;
}

export class ProjectPanels {
  private startedProjectIds = new Set<string>();
  private ephemeralPanelsByProject = new Map<string, Panel[]>();
  constructor(private dependencies: ProjectPanelsDependencies) {}
  toPanelViews(project: Project): { residentPanels: PanelView[]; ephemeralPanels: PanelView[] } {
    const toPanelView = (panel: Panel) => this.dependencies.supervision.toPanelView(panel);
    return {
      residentPanels: project.residentPanels.map(toPanelView),
      ephemeralPanels: this.listEphemeralPanels(project.id).map(toPanelView),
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
    const command = this.dependencies.readLaunchCommands()[panel.type];
    return this.dependencies.supervision.startRun(project, panel, {
      ...command,
      args: buildLaunchArguments(panel.type, command.args, initialInstruction),
    });
  }
  async startResidentPanelsOnce(project: Project): Promise<LaunchResult[]> {
    if (this.startedProjectIds.has(project.id)) return [];
    this.startedProjectIds.add(project.id);
    const launches: LaunchResult[] = [];
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return launches;
  }
  async withdrawFailedPanels(project: Project, launches: LaunchResult[]) {
    const panelIds = launches.filter(launch => launch.outcome === 'failed').map(launch => launch.run.panelId);
    if (panelIds.length) await this.removeResidentPanels(project, panelIds);
  }
  async restartResidentPanels(project: Project): Promise<{ launches: LaunchResult[]; error?: string }> {
    const launches: LaunchResult[] = [];
    if (!this.startedProjectIds.has(project.id)) return { launches };
    const failures = await this.dependencies.supervision.stopPanels(project.residentPanels);
    if (failures.length)
      return { launches, error: encodeMessage('projectRestartFailed', { reasons: failures.map(toNestedMessage) }) };
    for (const panel of project.residentPanels) launches.push(await this.startPanel(project, panel));
    return { launches };
  }
  async arrangeMissingLayout(project: Project, defaultLayout: Settings['defaultLayout']) {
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
    this.dependencies.onChanged();
    const launch = await this.startPanel(project, panel, initialInstruction);
    if (launch.outcome === 'failed') this.removeEphemeralPanel(project.id, panel.id);
    return { panel: structuredClone(panel), launch };
  }
  findPanelView(project: Project, panelId: string): PanelView | undefined {
    const panel = this.listPanels(project).find(panel => panel.id === panelId);
    return panel && this.dependencies.supervision.toPanelView(panel);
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
    this.dependencies.onChanged();
  }
  private async removeResidentPanels(project: Project, panelIds: string[]) {
    const nextProject = {
      ...project,
      residentPanels: project.residentPanels.filter(p => !panelIds.includes(p.id)),
      layout: panelIds.reduce((layout, id) => removePanelFromLayout(layout, id), project.layout),
    };
    await this.saveProject(nextProject);
    Object.assign(project, nextProject);
    this.dependencies.supervision.discardPanelRuns(panelIds);
    this.dependencies.onChanged();
  }
  async placePanelInLayout(project: Project, panelId: string, layout: Layout) {
    const panel = this.listEphemeralPanels(project.id).find(p => p.id === panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    const structure = parseLayoutStructure(layout);
    const placedPanelIds = listLayoutPanelIds(structure);
    const replacedPanels = project.residentPanels.filter(resident => !placedPanelIds.includes(resident.id));
    const takesReplacedPosition =
      replacedPanels.length === 1 &&
      String(findPanelPath(structure, panelId)) === String(findPanelPath(project.layout, replacedPanels[0].id));
    if (replacedPanels.length > 1 || (replacedPanels.length === 1 && !takesReplacedPosition))
      throw new Error(encodeMessage('layoutMismatch'));
    const residentPanels = [...project.residentPanels.filter(resident => !replacedPanels.includes(resident)), panel];
    await this.changeResidency(
      project,
      { ...project, residentPanels, layout: parseLayout(structure, residentPanels) },
      [...this.listEphemeralPanels(project.id).filter(p => p !== panel), ...replacedPanels],
    );
  }
  async movePanelToTray(project: Project, panelId: string) {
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
  private async changeResidency(project: Project, nextProject: Project, ephemeralPanels: Panel[]) {
    await this.saveProject(nextProject);
    Object.assign(project, nextProject);
    this.ephemeralPanelsByProject.set(project.id, ephemeralPanels);
    this.dependencies.onChanged();
  }
  async saveLayout(project: Project, layout: Layout | null) {
    const parsedLayout = parseLayout(layout, project.residentPanels);
    await this.saveProject({ ...project, layout: parsedLayout });
    project.layout = parsedLayout;
    this.dependencies.onChanged();
  }
  private saveProject(project: Project) {
    return this.dependencies.database.write(buildSaveProjectStatements(project));
  }
  stopProjectPanels(project: Project) {
    return this.dependencies.supervision.stopPanels(this.listPanels(project));
  }
  prepareDeletion(project: Project): PendingWrite {
    const panelIds = this.listPanels(project).map(panel => panel.id);
    return {
      statements: [buildDeleteProjectPanelsStatement(project.id)],
      applyToMemory: () => {
        this.dependencies.supervision.discardPanelRuns(panelIds);
        this.ephemeralPanelsByProject.delete(project.id);
        this.startedProjectIds.delete(project.id);
      },
    };
  }
}
