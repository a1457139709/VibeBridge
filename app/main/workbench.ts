import { encodeReference, encodeMessage, toNestedMessage } from '../shared/messages';
import { toDirectoryProblemMessage } from '../shared/directory-problem';
import { validateProjectName } from '../shared/project-name';
import type { Language, PanelPlacement, ProjectEditRequest, ProjectEditResult } from '../shared/model';
import { randomUUID } from 'node:crypto';
import {
  sidebars,
  sidebarPreferencesSchema,
  type Sidebar,
  type SidebarPreferences,
  listAssignedPanelTypes,
  arrangePanels,
  validateDraft,
  type DirectoryInspection,
  type Layout,
  type Project,
  type ProjectCreation,
  type ProjectDraft,
  type PanelCreation,
  type Snapshot,
  type WorkbenchEvent,
} from '../shared/model';
import type { PanelType } from '../shared/panel-types';
import { join } from 'node:path';
import { Database } from './persistence/database';
import { buildDeleteRepositoryBindingStatement, ProjectStore, repositoryBindingsFormat } from './persistence/storage';
import {
  buildActiveProjectStatement,
  buildDeletePanelsStatement,
  buildDeleteProjectStatement,
  buildSaveProjectStatements,
  projectsFormat,
  readActiveProjectId,
  readProjects,
} from './projects/project-storage';
import { SettingsModule } from './settings-module';
import { RunSupervision, type TerminalFactory } from './runs/run-supervision';
import { TerminalClient } from './runs/terminal-client';
import { ProjectPanels } from './projects/project-panels';
import { inspectDirectory } from './projects/project-directory';
import { type DirectAction, type RepositoryReference } from '../shared/forge/forge';
import { ProjectRepositories } from './projects/project-repositories';
import { createForges, type Forges } from './forge/forges';
import { Dispatches, type DispatchRecord } from './dispatch';
import {
  buildDeleteProjectDispatchRecordsStatement,
  dispatchRecordsFormat,
  readDispatchRecords,
} from './dispatch-storage';
import { buildSaveSidebarStatement, readSidebarPreferences, sidebarPreferencesFormat } from './sidebar-storage';
import type { DispatchRequest } from '../shared/dispatch';
import { cleanUpAfterFailure, toErrorMessage } from '../shared/caught-error';
import { SerialQueue } from './serial-queue';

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
  store: ProjectStore;
  settings: SettingsModule;
  stored: { bindings: Record<string, RepositoryReference>; dispatches: DispatchRecord[] };
}

export interface WorkbenchDependencies {
  createTerminal: TerminalFactory;
  forges: Forges;
}

export class Workbench {
  private state: Omit<Snapshot, 'projects' | 'settings' | 'settingsConflicts'> & { projects: Project[] } = {
    navigation: { ...sidebars.navigation.defaults },
    forgeSidebar: { ...sidebars.forgeSidebar.defaults },
    projects: [],
    activeProjectId: null,
    errors: [],
  };
  readonly runs: RunSupervision;
  readonly repositories: ProjectRepositories;
  readonly settings: SettingsModule;
  private listeners = new Set<(event: WorkbenchEvent) => void>();
  private operations = new SerialQueue();
  private panels: ProjectPanels;
  private dispatches: Dispatches;
  private quitting = false;
  private quitPromise?: Promise<void>;
  private database: Database;
  private store: ProjectStore;
  private constructor(
    { dataDirectory, database, store, settings, stored }: WorkbenchStorage,
    {
      forges = createForges(process.env),
      createTerminal = (onEvent, onFailure) => new TerminalClient(dataDirectory, onEvent, onFailure),
    }: Partial<WorkbenchDependencies>,
  ) {
    this.database = database;
    this.store = store;
    this.settings = settings;
    settings.subscribe(() => this.publishSnapshot());
    this.repositories = new ProjectRepositories({
      forges,
      stored: stored.bindings,
      store,
      directory: projectId => this.requireProject(projectId).directory,
      enqueueProjectOperation: (projectId, work) =>
        this.enqueueOperation(() => {
          this.requireProject(projectId);
          return work();
        }),
      changed: () => this.publishSnapshot(),
      emit: event => this.emit(event),
    });
    this.runs = new RunSupervision(
      dataDirectory,
      {
        onRunsChanged: () => this.publishSnapshot(),
        onTerminalEvent: event => this.emit(event),
        onFailure: message => this.reportError(message),
        onRunExited: run => {
          if (!this.quitting)
            void this.enqueueOperation(async () => {
              if (!this.runs.isExpected(run)) return;
              await this.panels.removePanel(this.requireProject(run.projectId), run.panelId);
            }).catch(error => this.reportError(error.message));
        },
      },
      { createTerminal },
    );
    this.panels = new ProjectPanels({
      database,
      supervision: this.runs,
      launchCommands: () => this.settings.current.launchCommands,
      changed: () => this.publishSnapshot(),
    });
    this.dispatches = new Dispatches(stored.dispatches, {
      database,
      supervision: this.runs,
      changed: () => this.publishSnapshot(),
      report: message => this.reportError(message),
    });
  }
  static async open(dataDirectory: string, dependencies: Partial<WorkbenchDependencies> = {}) {
    const settings = await SettingsModule.open(dataDirectory);
    let database: Database | undefined;
    try {
      database = await Database.open(join(dataDirectory, 'projects.sqlite'), storageFormats);
      const projects = await readProjects(database);
      const activeProjectId = await readActiveProjectId(database);
      const store = new ProjectStore(database);
      const { bindings } = await store.readStoredContent(projects);
      const sidebarPreferences = await readSidebarPreferences(database);
      const dispatches = await readDispatchRecords(database, projects);
      const workbench = new Workbench(
        { dataDirectory, database, store, settings, stored: { bindings, dispatches } },
        dependencies,
      );
      Object.assign(workbench.state, sidebarPreferences, {
        projects,
        activeProjectId,
        errors: settings.readFailure ? [settings.readFailure] : [],
      });
      return workbench;
    } catch (error) {
      if (database) await cleanUpAfterFailure(database.close());
      throw new WorkbenchOpenError(error, settings.current.language);
    }
  }
  buildSnapshot(): Snapshot {
    const views = this.state.projects.map(project => ({
      ...project,
      ...this.panels.toPanelViews(project),
      ...this.repositories.buildRepositoryView(project.id),
    }));
    return structuredClone({
      ...this.state,
      ...this.settings.buildView(),
      projects: this.dispatches.attachDispatchRecords(views),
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
    const directory = await this.inspectDirectory(path);
    if (directory.ok) return directory.directory;
    const { problem } = directory;
    if (problem.kind === 'duplicate' && problem.projectId === project.id) return project.directory;
    throw new Error(encodeReference(toDirectoryProblemMessage(problem, 'edit')));
  }
  createProject(draft: ProjectDraft): Promise<ProjectCreation> {
    return this.enqueueOperation(async () => {
      validateDraft(draft);
      const directory = await this.inspectDirectory(draft.directory);
      if (!directory.ok) throw new Error(encodeReference(toDirectoryProblemMessage(directory.problem, 'create')));
      const residentPanels = listAssignedPanelTypes(draft).map(type => ({ id: randomUUID(), type }));
      const project = {
        id: randomUUID(),
        name: draft.name.trim(),
        directory: directory.directory,
        residentPanels,
        layout: arrangePanels(
          residentPanels.map(p => p.id),
          this.settings.current.defaultLayout,
        ),
      };
      await this.database.write([...buildSaveProjectStatements(project), buildActiveProjectStatement(project.id)]);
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
      const next = {
        ...project,
        name: edit.name.trim(),
        directory: await this.validateEditedDirectory(project, edit.directory),
      };
      const changedDirectory = project.directory !== next.directory;
      if (!changedDirectory && project.name === next.name) return { project: structuredClone(project), launches: [] };
      await this.database.write(buildSaveProjectStatements(next));
      Object.assign(project, next);
      this.publishSnapshot();
      const result: ProjectEditResult = { project: structuredClone(project), launches: [] };
      if (changedDirectory && restart) Object.assign(result, await this.panels.restartResidentPanels(project));
      return result;
    });
  }
  async bindRepository(projectId: string, repository: RepositoryReference) {
    this.requireProject(projectId);
    await this.repositories.bind(projectId, repository);
  }
  async unbindRepository(projectId: string) {
    this.requireProject(projectId);
    await this.repositories.unbind(projectId);
  }
  deleteProject(id: string) {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(id);
      const failures = await this.panels.stopProjectPanels(project);
      if (failures.length)
        throw new Error(encodeMessage('projectDeleteFailed', { reasons: failures.map(toNestedMessage) }));
      const index = this.state.projects.indexOf(project);
      const nextActive =
        this.state.activeProjectId === id
          ? (this.state.projects[index + 1]?.id ?? this.state.projects[index - 1]?.id ?? null)
          : this.state.activeProjectId;
      await this.database.write([
        buildDeletePanelsStatement(id),
        buildDeleteRepositoryBindingStatement(id),
        buildDeleteProjectDispatchRecordsStatement(id),
        buildDeleteProjectStatement(id),
        buildActiveProjectStatement(nextActive),
      ]);
      this.state.projects = this.state.projects.filter(item => item.id !== id);
      this.panels.discardProjectPanels(project);
      this.repositories.discardProjectBinding(id);
      this.dispatches.discardProjectDispatches(id);
      const activateNext = this.state.activeProjectId === id;
      this.state.activeProjectId = nextActive;
      this.publishSnapshot();
      if (activateNext && nextActive) await this.panels.startResidentPanelsOnce(this.requireProject(nextActive));
    });
  }
  async refreshForgeList(projectId: string) {
    this.requireProject(projectId);
    await this.repositories.sidebar.refetchListAndOpenDetail(projectId);
  }
  async correctBindingPath(projectId: string) {
    this.requireProject(projectId);
    await this.repositories.correctBindingPath(projectId);
  }
  async fetchRepositoryChoices(projectId: string, directory: string) {
    this.requireProject(projectId);
    return this.repositories.fetchRepositoryChoices(projectId, directory);
  }
  async performDirectAction(projectId: string, action: DirectAction) {
    this.requireProject(projectId);
    return this.repositories.runDirectAction(projectId, action);
  }
  dispatch(projectId: string, request: DispatchRequest) {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(projectId);
      return this.dispatches.dispatch(
        {
          projectId,
          ...this.repositories.requireDispatchRepository(projectId),
          projectPanelAccess: this.panels.createProjectPanelAccess(project),
        },
        request,
        this.settings.current.workflows,
      );
    });
  }
  activateProject(id: string) {
    return this.enqueueOperation(async () => {
      const project = this.requireProject(id);
      await this.panels.arrangeMissingLayout(project, this.settings.current.defaultLayout);
      await this.database.write([buildActiveProjectStatement(id)]);
      this.state.activeProjectId = id;
      this.publishSnapshot();
      await this.panels.startResidentPanelsOnce(project);
    });
  }
  addPanel(projectId: string, panelType: PanelType): Promise<PanelCreation> {
    return this.enqueueOperation(() => this.panels.addPanel(this.requireProject(projectId), panelType));
  }
  closePanel(projectId: string, panelId: string) {
    return this.enqueueOperation(() => this.panels.closePanel(this.requireProject(projectId), panelId));
  }
  placeInLayout(projectId: string, { panelId, layout }: PanelPlacement) {
    return this.enqueueOperation(() => this.panels.placeInLayout(this.requireProject(projectId), panelId, layout));
  }
  moveToTray(projectId: string, panelId: string) {
    return this.enqueueOperation(() => this.panels.moveToTray(this.requireProject(projectId), panelId));
  }
  saveLayout(projectId: string, layout: Layout | null) {
    return this.enqueueOperation(() => this.panels.saveLayout(this.requireProject(projectId), layout));
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.enqueueOperation(async () => {
      const { minWidth, invalidMessage } = sidebars[sidebar];
      const parsed = sidebarPreferencesSchema.safeParse(preferences);
      if (!parsed.success) throw new Error(encodeMessage(invalidMessage));
      const value = { ...parsed.data, width: Math.max(minWidth, parsed.data.width) };
      await this.database.write([buildSaveSidebarStatement(sidebar, value)]);
      this.state[sidebar] = value;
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
        await this.runs.shutdown();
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
