import { encodeReference, encodeMessage, toNestedMessage } from '#shared/messages';
import { toDirectoryProblemMessage } from '#shared/directory-problem';
import { validateProjectName } from '#shared/project-name';
import type { Language, PanelPlacement, ProjectEditRequest, ProjectEditResult } from '#shared/model';
import { randomUUID } from 'node:crypto';
import {
  type Sidebar,
  type SidebarPreferences,
  listAssignedPanelTypes,
  arrangePanels,
  validateProjectDraft,
  type DirectoryInspection,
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
import { buildDeleteRepositoryBindingStatement, repositoryBindingsFormat } from './projects/repository-binding-storage';
import {
  buildSaveActiveProjectStatement,
  buildDeleteProjectPanelsStatement,
  buildDeleteProjectStatement,
  buildSaveProjectStatements,
  projectsFormat,
  readActiveProjectId,
  readProjects,
} from './projects/project-storage';
import { SettingsModule } from './settings/settings-module';
import { RunSupervision, type TerminalFactory } from './runs/run-supervision';
import { TerminalClient } from './runs/terminal-client';
import { ProjectPanels } from './projects/project-panels';
import { inspectDirectory } from './projects/project-directory';
import { type DirectAction, type RepositoryReference } from '#packages/forge/domain';
import { ProjectRepositories } from './projects/project-repositories';
import { createForges, type Forges } from '#packages/forge/index';
import { ForgeSidebarData } from '#packages/forge-sidebar/index';
import { Dispatches } from './dispatch/dispatches';
import { buildDeleteProjectDispatchRecordsStatement, dispatchRecordsFormat } from './dispatch/dispatch-storage';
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

const storageFormats = [projectsFormat, repositoryBindingsFormat, sidebarPreferencesFormat, dispatchRecordsFormat];

interface WorkbenchStorage {
  dataDirectory: string;
  database: Database;
  settings: SettingsModule;
  sidebars: Sidebars;
}

export interface WorkbenchDependencies {
  createTerminal: TerminalFactory;
  forges: Forges;
}

export class Workbench {
  private state: Omit<Snapshot, 'projects' | 'settings' | 'settingsConflicts' | Sidebar> & { projects: Project[] } = {
    projects: [],
    activeProjectId: null,
    errors: [],
  };
  readonly supervision: RunSupervision;
  private readonly repositories: ProjectRepositories;
  readonly forgeSidebar: ForgeSidebarData;
  readonly settings: SettingsModule;
  private sidebars: Sidebars;
  private listeners = new Set<(event: WorkbenchEvent) => void>();
  private operations = new SerialQueue();
  private panels: ProjectPanels;
  private dispatches: Dispatches;
  private quitting = false;
  private quitPromise?: Promise<void>;
  private database: Database;
  private constructor(
    { dataDirectory, database, settings, sidebars }: WorkbenchStorage,
    {
      forges = createForges(process.env),
      createTerminal = (onEvent, onFailure) => new TerminalClient(dataDirectory, onEvent, onFailure),
    }: Partial<WorkbenchDependencies>,
  ) {
    this.database = database;
    this.settings = settings;
    this.sidebars = sidebars;
    settings.subscribe(() => this.publishSnapshot());
    this.repositories = new ProjectRepositories({
      forges,
      database,
      requireProjectDirectory: projectId => this.requireProject(projectId).directory,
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
        onRunExited: run => {
          if (!this.quitting)
            void this.enqueueOperation(async () => {
              if (!this.supervision.isExpectedRun(run)) return;
              await this.panels.removePanel(this.requireProject(run.projectId), run.panelId);
            }).catch(error => this.reportError(error.message));
        },
      },
      { createTerminal },
    );
    this.panels = new ProjectPanels({
      database,
      supervision: this.supervision,
      readLaunchCommands: () => this.settings.currentSettings.launchCommands,
      onChanged: () => this.publishSnapshot(),
    });
    this.dispatches = new Dispatches({
      database,
      runs: this.supervision,
      projectPanels: {
        findPanel: (projectId, panelId) => this.panels.findPanelView(this.requireProject(projectId), panelId),
        addPanel: (projectId, panelType, initialInstruction) =>
          this.panels.addPanel(this.requireProject(projectId), panelType, initialInstruction),
        isPanelOpen: panelId =>
          this.state.projects.some(project => this.panels.listPanels(project).some(panel => panel.id === panelId)),
      },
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
      const projects = await readProjects(database);
      const activeProjectId = await readActiveProjectId(database);
      const sidebars = await Sidebars.open(database);
      workbench = new Workbench({ dataDirectory, database, settings, sidebars }, dependencies);
      await workbench.repositories.restoreBindings(projects);
      await workbench.dispatches.restoreRecords(projects);
      Object.assign(workbench.state, {
        projects,
        activeProjectId,
        errors: settings.readFailure ? [settings.readFailure] : [],
      });
      return workbench;
    } catch (error) {
      if (workbench) await ignoreCleanupFailure(workbench.supervision.shutdown());
      if (database) await ignoreCleanupFailure(database.close());
      throw new WorkbenchOpenError(error, settings.currentSettings.language);
    }
  }
  buildSnapshot(): Snapshot {
    const projects = this.state.projects.map(project => ({
      ...project,
      ...this.panels.toPanelViews(project),
      ...this.repositories.buildRepositoryView(project.id),
      dispatchRecords: this.dispatches.buildDispatchRecordViews(project.id),
    }));
    return structuredClone({
      ...this.state,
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
    this.state.errors.push(message);
    this.emit({ kind: 'error', message });
  }
  private enqueueOperation<T>(action: () => Promise<T>): Promise<T> {
    if (this.quitting) return Promise.reject(new Error(encodeMessage('quitting')));
    return this.operations.enqueue(action);
  }
  private requireProject(id: string) {
    const project = this.state.projects.find(p => p.id === id);
    if (!project) throw new Error(encodeMessage('projectMissing'));
    return project;
  }
  inspectDirectory(path: string): Promise<DirectoryInspection> {
    return inspectDirectory(path, this.state.projects);
  }
  private async validateEditedDirectory(project: Project, path: string): Promise<string> {
    const inspection = await this.inspectDirectory(path);
    if (inspection.ok) return inspection.directory;
    const { problem } = inspection;
    if (problem.kind === 'duplicate' && problem.projectId === project.id) return project.directory;
    throw new Error(encodeReference(toDirectoryProblemMessage(problem, 'edit')));
  }
  createProject(draft: ProjectDraft): Promise<ProjectCreation> {
    return this.enqueueOperation(async () => {
      validateProjectDraft(draft);
      const inspection = await this.inspectDirectory(draft.directory);
      if (!inspection.ok) throw new Error(encodeReference(toDirectoryProblemMessage(inspection.problem, 'create')));
      const residentPanels = listAssignedPanelTypes(draft).map(type => ({ id: randomUUID(), type }));
      const project = {
        id: randomUUID(),
        name: draft.name.trim(),
        directory: inspection.directory,
        residentPanels,
        layout: arrangePanels(
          residentPanels.map(p => p.id),
          this.settings.currentSettings.defaultLayout,
        ),
      };
      await this.database.write([...buildSaveProjectStatements(project), buildSaveActiveProjectStatement(project.id)]);
      this.state.projects.push(project);
      this.state.activeProjectId = project.id;
      this.publishSnapshot();
      const launches = await this.panels.startResidentPanelsOnce(project);
      await this.panels.withdrawFailedPanels(project, launches);
      return { project: structuredClone(project), launches };
    });
  }
  editProject(id: string, { edit, restart }: ProjectEditRequest): Promise<ProjectEditResult> {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(id);
      validateProjectName(edit.name);
      const editedProject = {
        ...project,
        name: edit.name.trim(),
        directory: await this.validateEditedDirectory(project, edit.directory),
      };
      const changedDirectory = project.directory !== editedProject.directory;
      if (!changedDirectory && project.name === editedProject.name)
        return { project: structuredClone(project), launches: [] };
      await this.database.write(buildSaveProjectStatements(editedProject));
      Object.assign(project, editedProject);
      this.publishSnapshot();
      const result: ProjectEditResult = { project: structuredClone(project), launches: [] };
      if (changedDirectory && restart) Object.assign(result, await this.panels.restartResidentPanels(project));
      return result;
    });
  }
  async bindRepository(projectId: string, repository: RepositoryReference) {
    this.requireProject(projectId);
    const listedRepository = await this.repositories.fetchListedRepository(repository);
    await this.enqueueOperation(async () => {
      this.requireProject(projectId);
      await this.repositories.saveBinding(projectId, listedRepository);
      this.forgeSidebar.discardProjectData(projectId);
      this.publishSnapshot();
    });
  }
  unbindRepository(projectId: string) {
    return this.enqueueOperation(async () => {
      this.requireProject(projectId);
      await this.repositories.deleteBinding(projectId);
      this.forgeSidebar.discardProjectData(projectId);
      this.publishSnapshot();
    });
  }
  deleteProject(id: string) {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(id);
      const failures = await this.panels.stopProjectPanels(project);
      if (failures.length)
        throw new Error(encodeMessage('projectDeleteFailed', { reasons: failures.map(toNestedMessage) }));
      const index = this.state.projects.indexOf(project);
      const nextActiveProjectId =
        this.state.activeProjectId === id
          ? (this.state.projects[index + 1]?.id ?? this.state.projects[index - 1]?.id ?? null)
          : this.state.activeProjectId;
      await this.database.write([
        buildDeleteProjectPanelsStatement(id),
        buildDeleteRepositoryBindingStatement(id),
        buildDeleteProjectDispatchRecordsStatement(id),
        buildDeleteProjectStatement(id),
        buildSaveActiveProjectStatement(nextActiveProjectId),
      ]);
      this.state.projects = this.state.projects.filter(item => item.id !== id);
      this.panels.discardProjectPanels(project);
      this.repositories.discardProjectBinding(id);
      this.forgeSidebar.discardProjectData(id);
      this.dispatches.discardProjectDispatches(id);
      const wasActive = this.state.activeProjectId === id;
      this.state.activeProjectId = nextActiveProjectId;
      this.publishSnapshot();
      if (wasActive && nextActiveProjectId)
        await this.panels.startResidentPanelsOnce(this.requireProject(nextActiveProjectId));
    });
  }
  async refreshForgeList(projectId: string) {
    this.requireProject(projectId);
    await this.forgeSidebar.refetchListAndOpenDetail(projectId);
    await this.enqueueOperation(async () => {
      this.requireProject(projectId);
      const { corrected } = await this.repositories.correctBindingPath(projectId);
      if (corrected) this.publishSnapshot();
    });
  }
  async fetchRepositoryChoices(projectId: string, directory: string) {
    this.requireProject(projectId);
    return this.repositories.fetchRepositoryChoices(projectId, directory);
  }
  async performDirectAction(projectId: string, action: DirectAction) {
    this.requireProject(projectId);
    const result = await this.repositories.performDirectAction(projectId, action);
    if (result.ok)
      this.forgeSidebar.refetchItemChangedBy(projectId, action).catch(error => this.reportError(toErrorMessage(error)));
    return result;
  }
  dispatchIssue(projectId: string, request: DispatchRequest) {
    return this.enqueueOperation(async () => {
      this.requireProject(projectId);
      return this.dispatches.dispatchIssue(projectId, request);
    });
  }
  activateProject(id: string) {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(id);
      await this.panels.arrangeMissingLayout(project, this.settings.currentSettings.defaultLayout);
      await this.database.write([buildSaveActiveProjectStatement(id)]);
      this.state.activeProjectId = id;
      this.publishSnapshot();
      await this.panels.startResidentPanelsOnce(project);
    });
  }
  async startActiveProjectPanels() {
    const { activeProjectId } = this.state;
    if (activeProjectId) await this.activateProject(activeProjectId);
  }
  addPanel(projectId: string, panelType: PanelType): Promise<PanelCreation> {
    return this.enqueueOperation(() => this.panels.addPanel(this.requireProject(projectId), panelType));
  }
  closePanel(projectId: string, panelId: string) {
    return this.enqueueOperation(() => this.panels.closePanel(this.requireProject(projectId), panelId));
  }
  placePanelInLayout(projectId: string, { panelId, layout }: PanelPlacement) {
    return this.enqueueOperation(() => this.panels.placePanelInLayout(this.requireProject(projectId), panelId, layout));
  }
  movePanelToTray(projectId: string, panelId: string) {
    return this.enqueueOperation(() => this.panels.movePanelToTray(this.requireProject(projectId), panelId));
  }
  saveLayout(projectId: string, layout: Layout | null) {
    return this.enqueueOperation(() => this.panels.saveLayout(this.requireProject(projectId), layout));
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
