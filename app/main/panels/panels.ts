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
  type PanelPlacement,
  type PanelView,
  type Settings,
} from '#shared/model';
import { buildLaunchArguments, panelTypes, type PanelType } from '#shared/panel-types';
import type { Database } from '#packages/persistence/index';
import type { PendingWrite } from '../projects/pending-write';
import type { StoredProject } from '../projects/project-data';
import {
  buildDeletePanelsStatements,
  buildSavePanelsStatements,
  readStoredPanels,
  type StoredPanels,
} from './panel-storage';
import type { RunSupervision, StopFailure } from '../runs/run-supervision';

interface PanelsDependencies {
  database: Database;
  supervision: RunSupervision;
  readLaunchCommands: () => Settings['launchCommands'];
  readDefaultLayout: () => Settings['defaultLayout'];
  requireProjectDirectory: (projectId: string) => string;
  onChanged: () => void;
}

interface PanelRecords extends StoredPanels {
  ephemeralPanels: Panel[];
}

export interface PanelLocation {
  projectId: string;
  panelId: string;
}

export class Panels {
  private startedProjectIds = new Set<string>();
  private runIdsByPanel = new Map<string, string>();
  private replacedRunIdsByPanel = new Map<string, string>();
  private recordsByProject = new Map<string, PanelRecords>();
  constructor(private dependencies: PanelsDependencies) {}
  async restorePanels(projects: StoredProject[]) {
    const { database, readDefaultLayout } = this.dependencies;
    const recordsByProject = new Map<string, PanelRecords>();
    for (const project of projects) {
      const storedPanels = await readStoredPanels(database, project, readDefaultLayout());
      recordsByProject.set(project.id, { ...storedPanels, ephemeralPanels: [] });
    }
    this.recordsByProject = recordsByProject;
  }
  private requireRecords(projectId: string) {
    const records = this.recordsByProject.get(projectId);
    if (!records) throw new Error(encodeMessage('projectMissing'));
    return records;
  }
  buildPanelsView(projectId: string): {
    residentPanels: PanelView[];
    ephemeralPanels: PanelView[];
    layout: Layout | null;
  } {
    const { residentPanels, ephemeralPanels, layout } = this.requireRecords(projectId);
    return {
      residentPanels: residentPanels.map(panel => this.toPanelView(panel)),
      ephemeralPanels: ephemeralPanels.map(panel => this.toPanelView(panel)),
      layout,
    };
  }
  private toPanelView(panel: Panel): PanelView {
    return {
      ...panel,
      ...(this.findRunView(this.runIdsByPanel.get(panel.id)) ??
        this.findRunView(this.replacedRunIdsByPanel.get(panel.id))),
    };
  }
  private findRunView(runId: string | undefined) {
    return runId === undefined ? undefined : this.dependencies.supervision.findRunView(runId);
  }
  findPanelView(projectId: string, panelId: string): PanelView | undefined {
    const panel = listProjectPanels(this.requireRecords(projectId)).find(panel => panel.id === panelId);
    return panel && this.toPanelView(panel);
  }
  isPanelOpen(panelId: string) {
    return [...this.recordsByProject.values()].some(records =>
      listProjectPanels(records).some(panel => panel.id === panelId),
    );
  }
  findPanelLocation(sessionId: string): PanelLocation | undefined {
    const run = this.dependencies.supervision.findRunOnSession(sessionId);
    return run && this.findPanelOfRun(run.id);
  }
  private findPanelOfRun(runId: string): PanelLocation | undefined {
    for (const [projectId, records] of this.recordsByProject) {
      const panel = listProjectPanels(records).find(panel => this.runIdsByPanel.get(panel.id) === runId);
      if (panel) return { projectId, panelId: panel.id };
    }
    return undefined;
  }
  private async startPanel(projectId: string, panel: Panel, initialInstruction?: string): Promise<LaunchResult> {
    const { supervision, readLaunchCommands, requireProjectDirectory } = this.dependencies;
    const command = readLaunchCommands()[panel.type];
    const directory = requireProjectDirectory(projectId);
    const runId = randomUUID();
    const replacedRunId = this.runIdsByPanel.get(panel.id);
    if (replacedRunId) this.replacedRunIdsByPanel.set(panel.id, replacedRunId);
    this.runIdsByPanel.set(panel.id, runId);
    const launch = await supervision.startRun({
      runId,
      panelType: panel.type,
      directory,
      command: { ...command, args: buildLaunchArguments(panel.type, command.args, initialInstruction) },
    });
    if (replacedRunId) {
      this.replacedRunIdsByPanel.delete(panel.id);
      supervision.discardRuns([replacedRunId]);
    }
    return { ...launch, panelId: panel.id, panelType: panel.type };
  }
  private async startResidentPanels(projectId: string): Promise<LaunchResult[]> {
    this.startedProjectIds.add(projectId);
    const launches: LaunchResult[] = [];
    for (const panel of this.requireRecords(projectId).residentPanels)
      launches.push(await this.startPanel(projectId, panel));
    return launches;
  }
  async startCreatedPanels(projectId: string): Promise<LaunchResult[]> {
    const launches = await this.startResidentPanels(projectId);
    const failedPanelIds = launches.filter(launch => launch.outcome === 'failed').map(launch => launch.panelId);
    if (failedPanelIds.length) await this.removeResidentPanels(projectId, failedPanelIds);
    return launches;
  }
  async startResidentPanelsOnce(projectId: string) {
    if (!this.startedProjectIds.has(projectId)) await this.startResidentPanels(projectId);
  }
  async restartResidentPanels(projectId: string): Promise<{ launches: LaunchResult[]; error?: string }> {
    if (!this.startedProjectIds.has(projectId)) return { launches: [] };
    const failures = await this.stopPanels(this.requireRecords(projectId).residentPanels);
    if (failures.length)
      return { launches: [], error: encodeMessage('projectRestartFailed', { reasons: failures.map(toNestedMessage) }) };
    return { launches: await this.startResidentPanels(projectId) };
  }
  async addPanel(projectId: string, panelType: PanelType, initialInstruction?: string): Promise<PanelCreation> {
    if (!panelTypes.includes(panelType)) throw new Error(encodeMessage('panelTypeInvalid'));
    const records = this.requireRecords(projectId);
    if (isPanelLimitReached(records)) throw new Error(encodeMessage('panelLimit'));
    const panel = { id: randomUUID(), type: panelType };
    records.ephemeralPanels = [...records.ephemeralPanels, panel];
    this.dependencies.onChanged();
    const launch = await this.startPanel(projectId, panel, initialInstruction);
    if (launch.outcome === 'failed') this.removeEphemeralPanel(projectId, panel.id);
    return { panel: structuredClone(panel), launch };
  }
  async closePanel(projectId: string, panelId: string) {
    if (!this.findPanelView(projectId, panelId)) throw new Error(encodeMessage('panelMissing'));
    const runId = this.runIdsByPanel.get(panelId);
    if (runId) await this.dependencies.supervision.stopRun(runId);
    await this.removePanel(projectId, panelId);
  }
  async removePanelOfExitedRun(runId: string) {
    const location = this.findPanelOfRun(runId);
    if (location) await this.removePanel(location.projectId, location.panelId);
  }
  private async removePanel(projectId: string, panelId: string) {
    if (this.requireRecords(projectId).ephemeralPanels.some(panel => panel.id === panelId))
      this.removeEphemeralPanel(projectId, panelId);
    else await this.removeResidentPanels(projectId, [panelId]);
  }
  private removeEphemeralPanel(projectId: string, panelId: string) {
    const records = this.requireRecords(projectId);
    records.ephemeralPanels = records.ephemeralPanels.filter(panel => panel.id !== panelId);
    this.discardPanelRuns([panelId]);
    this.dependencies.onChanged();
  }
  private async removeResidentPanels(projectId: string, panelIds: string[]) {
    const { residentPanels, layout } = this.requireRecords(projectId);
    await this.saveRecords(projectId, {
      residentPanels: residentPanels.filter(panel => !panelIds.includes(panel.id)),
      layout: panelIds.reduce(removePanelFromLayout, layout),
    });
    this.discardPanelRuns(panelIds);
    this.dependencies.onChanged();
  }
  private discardPanelRuns(panelIds: string[]) {
    this.dependencies.supervision.discardRuns(panelIds.flatMap(panelId => this.runIdsByPanel.get(panelId) ?? []));
    for (const panelId of panelIds) this.runIdsByPanel.delete(panelId);
  }
  async placePanelInLayout(projectId: string, { panelId, layout }: PanelPlacement) {
    const records = this.requireRecords(projectId);
    const panel = records.ephemeralPanels.find(p => p.id === panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    const structure = parseLayoutStructure(layout);
    const placedPanelIds = listLayoutPanelIds(structure);
    const replacedPanels = records.residentPanels.filter(resident => !placedPanelIds.includes(resident.id));
    const takesReplacedPosition =
      replacedPanels.length === 1 &&
      String(findPanelPath(structure, panelId)) === String(findPanelPath(records.layout, replacedPanels[0].id));
    if (replacedPanels.length > 1 || (replacedPanels.length === 1 && !takesReplacedPosition))
      throw new Error(encodeMessage('layoutMismatch'));
    const residentPanels = [...records.residentPanels.filter(resident => !replacedPanels.includes(resident)), panel];
    await this.saveRecords(projectId, {
      residentPanels,
      layout: parseLayout(structure, residentPanels),
      ephemeralPanels: [...records.ephemeralPanels.filter(p => p !== panel), ...replacedPanels],
    });
    this.dependencies.onChanged();
  }
  async movePanelToTray(projectId: string, panelId: string) {
    const { residentPanels, ephemeralPanels, layout } = this.requireRecords(projectId);
    const panel = residentPanels.find(p => p.id === panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    await this.saveRecords(projectId, {
      residentPanels: residentPanels.filter(p => p !== panel),
      layout: removePanelFromLayout(layout, panelId),
      ephemeralPanels: [...ephemeralPanels, panel],
    });
    this.dependencies.onChanged();
  }
  async saveLayout(projectId: string, layout: Layout | null) {
    const { residentPanels } = this.requireRecords(projectId);
    await this.saveRecords(projectId, { residentPanels, layout: parseLayout(layout, residentPanels) });
    this.dependencies.onChanged();
  }
  private async saveRecords(projectId: string, changedRecords: StoredPanels & Partial<PanelRecords>) {
    await this.dependencies.database.write(buildSavePanelsStatements(projectId, changedRecords));
    Object.assign(this.requireRecords(projectId), changedRecords);
  }
  stopProjectPanels(projectId: string) {
    return this.stopPanels(listProjectPanels(this.requireRecords(projectId)));
  }
  private async stopPanels(panels: Panel[]): Promise<string[]> {
    const panelIds = panels.map(panel => panel.id);
    const formatStopFailure = (failure: StopFailure) =>
      failure.kind === 'hostStopped'
        ? failure.reason
        : encodeMessage('panelFailure', {
            number: panelIds.findIndex(panelId => this.runIdsByPanel.get(panelId) === failure.runId) + 1,
            reason: toNestedMessage(failure.reason),
          });
    const runIds = panelIds.flatMap(panelId => this.runIdsByPanel.get(panelId) ?? []);
    return (await this.dependencies.supervision.stopRuns(runIds)).map(formatStopFailure);
  }
  prepareCreation(projectId: string, types: PanelType[]): PendingWrite {
    const residentPanels = types.map(type => ({ id: randomUUID(), type }));
    const layout = arrangePanels(
      residentPanels.map(panel => panel.id),
      this.dependencies.readDefaultLayout(),
    );
    return {
      statements: buildSavePanelsStatements(projectId, { residentPanels, layout }),
      applyToMemory: () => {
        this.recordsByProject.set(projectId, { residentPanels, layout, ephemeralPanels: [] });
      },
    };
  }
  prepareDeletion(projectId: string): PendingWrite {
    const panelIds = listProjectPanels(this.requireRecords(projectId)).map(panel => panel.id);
    return {
      statements: buildDeletePanelsStatements(projectId),
      applyToMemory: () => {
        this.discardPanelRuns(panelIds);
        this.recordsByProject.delete(projectId);
        this.startedProjectIds.delete(projectId);
      },
    };
  }
}
