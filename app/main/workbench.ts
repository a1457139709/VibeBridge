import { encodeMessage, toNestedMessage } from '#shared/messages';
import type { Language, PanelPlacement, ProjectEditRequest, ProjectEditResult } from '#shared/model';
import {
  type Sidebar,
  type SidebarPreferences,
  listAssignedPanelTypes,
  validateProjectDraft,
  type Layout,
  type Project,
  type ProjectCreation,
  type ProjectDraft,
  type PanelCreation,
  type Snapshot,
  type WorkbenchEvent,
} from '#shared/model';
import type { PanelType } from '#shared/panel-types';
import { join } from 'node:path';
import { Database } from '#packages/persistence/index';
import { repositoryBindingsFormat } from './projects/repository-binding-storage';
import { projectsFormat } from './projects/project-storage';
import { Projects } from './projects/projects';
import { SettingsModule } from './settings/settings-module';
import { RunSupervision, type TerminalFactory } from './runs/run-supervision';
import { TerminalClient } from './runs/terminal-client';
import type { PendingWrite } from './projects/pending-write';
import { Panels } from './panels/panels';
import { panelsFormat } from './panels/panel-storage';
import { type DirectAction, type RepositoryReference } from '#packages/forge/domain';
import { ProjectRepositories } from './projects/project-repositories';
import { createForges, type Forges } from '#packages/forge/index';
import { ForgeSidebarData } from '#packages/forge-sidebar/index';
import { Dispatches } from './dispatch/dispatches';
import { dispatchRecordsFormat } from './dispatch/dispatch-storage';
import { sidebarPreferencesFormat } from './sidebars/sidebar-storage';
import { Sidebars } from './sidebars/sidebars';
import type { DispatchRequest } from '#shared/dispatch/dispatch-request';
import { ignoreCleanupFailure, toErrorMessage } from '#shared/caught-error';
import { SerialQueue } from '#shared/serial-queue';

export class WorkbenchOpenError extends Error {
  constructor(
    error: unknown,
    readonly language: Language,
  ) {
    super(toErrorMessage(error), { cause: error });
  }
}

const storageFormats = [
  projectsFormat,
  panelsFormat,
  repositoryBindingsFormat,
  sidebarPreferencesFormat,
  dispatchRecordsFormat,
];

interface WorkbenchStorage {
  dataDirectory: string;
  database: Database;
  projects: Projects;
  settings: SettingsModule;
  sidebars: Sidebars;
}

export interface WorkbenchDependencies {
  createTerminal: TerminalFactory;
  forges: Forges;
}

export class Workbench {
  private errors: string[];
  readonly projects: Projects;
  readonly supervision: RunSupervision;
  private readonly repositories: ProjectRepositories;
  readonly forgeSidebar: ForgeSidebarData;
  readonly settings: SettingsModule;
  private sidebars: Sidebars;
  private listeners = new Set<(event: WorkbenchEvent) => void>();
  private operations = new SerialQueue();
  private panels: Panels;
  private dispatches: Dispatches;
  private quitting = false;
  private quitPromise?: Promise<void>;
  private database: Database;
  private constructor(
    { dataDirectory, database, projects, settings, sidebars }: WorkbenchStorage,
    {
      forges = createForges(process.env),
      createTerminal = (onEvent, onFailure) => new TerminalClient(dataDirectory, onEvent, onFailure),
    }: Partial<WorkbenchDependencies>,
  ) {
    this.database = database;
    this.projects = projects;
    this.errors = settings.readFailure ? [settings.readFailure] : [];
    this.settings = settings;
    this.sidebars = sidebars;
    settings.subscribe(() => this.publishSnapshot());
    this.repositories = new ProjectRepositories({
      forges,
      database,
      requireProjectDirectory: projectId => projects.requireProject(projectId).directory,
    });
    this.forgeSidebar = new ForgeSidebarData(
      forges,
      {
        findBoundRepository: projectId => this.repositories.findBinding(projectId),
        fetchRepositoryChoices: projectId => this.repositories.fetchRepositoryChoices(projectId),
      },
      event => this.emit(event),
    );
    this.supervision = new RunSupervision(
      dataDirectory,
      {
        onRunsChanged: () => this.publishSnapshot(),
        onTerminalEvent: event => this.emit(event),
        onFailure: message => this.reportError(message),
        onRunExited: runId => {
          if (!this.quitting)
            void this.enqueueOperation(() => this.panels.removePanelOfExitedRun(runId)).catch(error =>
              this.reportError(error.message),
            );
        },
      },
      { createTerminal },
    );
    this.panels = new Panels({
      database,
      supervision: this.supervision,
      readLaunchCommands: () => this.settings.currentSettings.launchCommands,
      readDefaultLayout: () => this.settings.currentSettings.defaultLayout,
      requireProjectDirectory: projectId => projects.requireProject(projectId).directory,
      onChanged: () => this.publishSnapshot(),
    });
    this.dispatches = new Dispatches({
      database,
      runs: this.supervision,
      panels: this.panels,
      findRepository: projectId => this.repositories.findDispatchRepository(projectId),
      readWorkflowSettings: () => this.settings.currentSettings.workflows,
      onChanged: () => this.publishSnapshot(),
      reportError: message => this.reportError(message),
    });
  }
  static async open(dataDirectory: string, dependencies: Partial<WorkbenchDependencies> = {}) {
    const settings = await SettingsModule.open(dataDirectory);
    let database: Database | undefined;
    let workbench: Workbench | undefined;
    try {
      database = await Database.open(join(dataDirectory, 'projects.sqlite'), storageFormats);
      const projects = await Projects.open(database);
      const sidebars = await Sidebars.open(database);
      workbench = new Workbench({ dataDirectory, database, projects, settings, sidebars }, dependencies);
      const storedProjects = [...projects.records];
      await workbench.panels.restorePanels(storedProjects);
      await workbench.repositories.restoreBindings(storedProjects);
      await workbench.dispatches.restoreRecords(storedProjects);
      return workbench;
    } catch (error) {
      if (workbench) await ignoreCleanupFailure(workbench.supervision.shutdown());
      if (database) await ignoreCleanupFailure(database.close());
      throw new WorkbenchOpenError(error, settings.currentSettings.language);
    }
  }
  buildSnapshot(): Snapshot {
    const projects = this.projects.records.map(project => ({
      ...project,
      ...this.panels.buildPanelsView(project.id),
      ...this.repositories.buildRepositoryView(project.id),
      dispatchRecords: this.dispatches.buildDispatchRecordViews(project.id),
    }));
    return structuredClone({
      activeProjectId: this.projects.activeProjectId,
      errors: this.errors,
      ...this.sidebars.currentPreferences,
      ...this.settings.buildView(),
      projects,
    });
  }
  subscribe(listener: (event: WorkbenchEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private emit(event: WorkbenchEvent) {
    for (const listener of this.listeners) listener(event);
  }
  private publishSnapshot() {
    this.emit({ kind: 'snapshot', snapshot: this.buildSnapshot() });
  }
  private reportError(message: string) {
    this.errors.push(message);
    this.emit({ kind: 'error', message });
  }
  private enqueueOperation<T>(action: () => Promise<T>): Promise<T> {
    if (this.quitting) return Promise.reject(new Error(encodeMessage('quitting')));
    return this.operations.enqueue(action);
  }
  private enqueueProjectOperation<T>(projectId: string, action: () => Promise<T>): Promise<T> {
    return this.enqueueOperation(async () => {
      this.projects.requireProject(projectId);
      return action();
    });
  }
  createProject(draft: ProjectDraft): Promise<ProjectCreation> {
    return this.enqueueOperation(async () => {
      validateProjectDraft(draft);
      const projectCreation = await this.projects.prepareCreation(draft);
      const { projectId } = projectCreation;
      await this.commitWrites([projectCreation, this.panels.prepareCreation(projectId, listAssignedPanelTypes(draft))]);
      this.publishSnapshot();
      const launches = await this.panels.startCreatedPanels(projectId);
      return { project: this.buildProject(projectId), launches };
    });
  }
  private buildProject(projectId: string): Project {
    const { residentPanels, layout } = this.panels.buildPanelsView(projectId);
    return structuredClone({
      ...this.projects.requireProject(projectId),
      residentPanels: residentPanels.map(({ id, type }) => ({ id, type })),
      layout,
    });
  }
  editProject(id: string, { edit, restart }: ProjectEditRequest): Promise<ProjectEditResult> {
    return this.enqueueProjectOperation(id, async () => {
      const { saved, directoryChanged } = await this.projects.saveEdit(id, edit);
      if (saved) this.publishSnapshot();
      const result: ProjectEditResult = { project: this.buildProject(id), launches: [] };
      if (directoryChanged && restart) Object.assign(result, await this.panels.restartResidentPanels(id));
      return result;
    });
  }
  async bindRepository(projectId: string, repository: RepositoryReference) {
    this.projects.requireProject(projectId);
    const listedRepository = await this.repositories.fetchListedRepository(repository);
    await this.enqueueProjectOperation(projectId, async () => {
      await this.repositories.saveBinding(projectId, listedRepository);
      this.forgeSidebar.discardProjectData(projectId);
      this.publishSnapshot();
    });
  }
  unbindRepository(projectId: string) {
    return this.enqueueProjectOperation(projectId, async () => {
      await this.repositories.deleteBinding(projectId);
      this.forgeSidebar.discardProjectData(projectId);
      this.publishSnapshot();
    });
  }
  deleteProject(id: string) {
    return this.enqueueProjectOperation(id, async () => {
      const failures = await this.panels.stopProjectPanels(id);
      if (failures.length)
        throw new Error(encodeMessage('projectDeleteFailed', { reasons: failures.map(toNestedMessage) }));
      const wasActive = this.projects.activeProjectId === id;
      await this.commitWrites([
        this.panels.prepareDeletion(id),
        this.repositories.prepareDeletion(id),
        this.dispatches.prepareDeletion(id),
        this.projects.prepareDeletion(id),
      ]);
      this.forgeSidebar.discardProjectData(id);
      this.publishSnapshot();
      const { activeProjectId } = this.projects;
      if (wasActive && activeProjectId) await this.panels.startResidentPanelsOnce(activeProjectId);
    });
  }
  private async commitWrites(writes: PendingWrite[]) {
    await this.database.write(writes.flatMap(write => write.statements));
    for (const write of writes) write.applyToMemory();
  }
  async refreshForgeList(projectId: string) {
    this.projects.requireProject(projectId);
    await this.forgeSidebar.refetchListAndOpenDetail(projectId);
    await this.enqueueProjectOperation(projectId, async () => {
      const { corrected } = await this.repositories.correctBindingPath(projectId);
      if (corrected) this.publishSnapshot();
    });
  }
  async fetchRepositoryChoices(projectId: string, directory: string) {
    this.projects.requireProject(projectId);
    return this.repositories.fetchRepositoryChoices(projectId, directory);
  }
  async performDirectAction(projectId: string, action: DirectAction) {
    this.projects.requireProject(projectId);
    const result = await this.repositories.performDirectAction(projectId, action);
    if (result.ok)
      this.forgeSidebar.refetchItemChangedBy(projectId, action).catch(error => this.reportError(toErrorMessage(error)));
    return result;
  }
  dispatchIssue(projectId: string, request: DispatchRequest) {
    return this.enqueueProjectOperation(projectId, () => this.dispatches.dispatchIssue(projectId, request));
  }
  activateProject(id: string) {
    return this.enqueueProjectOperation(id, async () => {
      await this.projects.saveActiveProject(id);
      this.publishSnapshot();
      await this.panels.startResidentPanelsOnce(id);
    });
  }
  async startActiveProjectPanels() {
    const { activeProjectId } = this.projects;
    if (activeProjectId) await this.activateProject(activeProjectId);
  }
  addPanel(projectId: string, panelType: PanelType): Promise<PanelCreation> {
    return this.enqueueProjectOperation(projectId, () => this.panels.addPanel(projectId, panelType));
  }
  closePanel(projectId: string, panelId: string) {
    return this.enqueueProjectOperation(projectId, () => this.panels.closePanel(projectId, panelId));
  }
  placePanelInLayout(projectId: string, placement: PanelPlacement) {
    return this.enqueueProjectOperation(projectId, () => this.panels.placePanelInLayout(projectId, placement));
  }
  movePanelToTray(projectId: string, panelId: string) {
    return this.enqueueProjectOperation(projectId, () => this.panels.movePanelToTray(projectId, panelId));
  }
  saveLayout(projectId: string, layout: Layout | null) {
    return this.enqueueProjectOperation(projectId, () => this.panels.saveLayout(projectId, layout));
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.enqueueOperation(async () => {
      await this.sidebars.savePreferences(sidebar, preferences);
      this.publishSnapshot();
    });
  }
  quit(): Promise<void> {
    if (this.quitPromise) return this.quitPromise;
    this.quitting = true;
    this.quitPromise = (async () => {
      await this.operations.waitUntilDrained();
      let error: unknown;
      try {
        await this.settings.writeBackAndRefuseSaves();
      } catch (failure) {
        error = failure;
      }
      try {
        await this.supervision.shutdown();
      } catch (failure) {
        error ??= failure;
      }
      try {
        await this.database.close();
      } catch (failure) {
        error ??= failure;
      }
      if (error) throw error;
    })();
    return this.quitPromise;
  }
}
