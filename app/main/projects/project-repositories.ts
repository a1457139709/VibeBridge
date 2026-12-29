import { encodeMessage, toNestedMessage } from '#shared/messages';
import {
  toForgeErrorMessage,
  type DirectAction,
  type ForgeDescription,
  type ForgeResult,
  type RepositoryChoices,
  type RepositoryReference,
} from '#packages/forge/domain';
import type { ForgeSidebarEvent } from '#packages/forge-sidebar/protocol';
import { ForgeSidebarData } from '#packages/forge-sidebar/index';
import { defaultForgeId, type Forges } from '#packages/forge/index';
import { readOriginUrl } from '#packages/forge/origin';
import type { Database } from '#packages/persistence/index';
import type { DispatchRepository } from '../dispatch/dispatches';
import type { StoredProject } from './project-data';
import {
  buildDeleteRepositoryBindingStatement,
  buildSaveRepositoryBindingStatement,
  readRepositoryBindings,
} from './repository-binding-storage';

interface ProjectRepositoriesDependencies {
  forges: Forges;
  database: Database;
  requireProjectDirectory: (projectId: string) => string;
  enqueueProjectOperation: <T>(projectId: string, work: () => Promise<T>) => Promise<T>;
  onChanged: () => void;
  emitSidebarEvent: (event: ForgeSidebarEvent) => void;
}

export class ProjectRepositories {
  readonly sidebar: ForgeSidebarData;
  private bindingsByProject = new Map<string, RepositoryReference>();
  constructor(private dependencies: ProjectRepositoriesDependencies) {
    this.sidebar = new ForgeSidebarData(
      dependencies.forges,
      {
        findBoundRepository: projectId => this.findBinding(projectId),
        fetchRepositoryChoices: projectId => this.fetchRepositoryChoices(projectId),
      },
      dependencies.emitSidebarEvent,
    );
  }
  async restoreBindings(projects: StoredProject[]) {
    this.bindingsByProject = await readRepositoryBindings(this.dependencies.database, projects);
  }
  private findBinding(projectId: string) {
    return this.bindingsByProject.get(projectId) ?? null;
  }
  private chooseForge(boundRepository: RepositoryReference | null) {
    return this.dependencies.forges[boundRepository?.forgeId ?? defaultForgeId];
  }
  private requireBinding(projectId: string) {
    const repository = this.bindingsByProject.get(projectId);
    if (!repository) throw new Error(encodeMessage('noRepositoryBound'));
    return repository;
  }
  buildRepositoryView(projectId: string): ForgeDescription & { repository: RepositoryReference | null } {
    const repository = this.findBinding(projectId);
    return { repository, ...this.chooseForge(repository).description };
  }
  async fetchRepositoryChoices(
    projectId: string,
    directory = this.dependencies.requireProjectDirectory(projectId),
  ): Promise<ForgeResult<RepositoryChoices>> {
    const boundRepository = this.findBinding(projectId);
    const originUrl = await readOriginUrl(directory);
    const forge = this.chooseForge(boundRepository);
    return forge.fetchRepositoryChoices(boundRepository?.host ?? forge.defaultHost, originUrl);
  }
  async bindRepository(projectId: string, repository: RepositoryReference) {
    const forge = this.chooseForge(repository);
    const listing = await forge.fetchListedRepository(repository);
    if (!listing.ok) {
      const reason = toForgeErrorMessage(listing.error, forge.description.forge.cli);
      throw new Error(encodeMessage('bindListFailed', { reason: toNestedMessage(reason) }));
    }
    const listedRepository = listing.value;
    if (!listedRepository) throw new Error(encodeMessage('repositoryNotListed'));
    await this.dependencies.enqueueProjectOperation(projectId, async () => {
      await this.dependencies.database.write([buildSaveRepositoryBindingStatement(projectId, listedRepository)]);
      this.bindingsByProject.set(projectId, listedRepository);
      this.sidebar.discardProjectData(projectId);
      this.dependencies.onChanged();
    });
  }
  unbindRepository(projectId: string) {
    return this.dependencies.enqueueProjectOperation(projectId, async () => {
      await this.dependencies.database.write([buildDeleteRepositoryBindingStatement(projectId)]);
      this.bindingsByProject.delete(projectId);
      this.sidebar.discardProjectData(projectId);
      this.dependencies.onChanged();
    });
  }
  correctBindingPath(projectId: string) {
    return this.dependencies.enqueueProjectOperation(projectId, async () => {
      const boundRepository = this.findBinding(projectId);
      if (!boundRepository) return;
      const currentRepository = this.chooseForge(boundRepository).chooseCurrentRepository(boundRepository);
      if (currentRepository.path === boundRepository.path) return;
      await this.dependencies.database.write([buildSaveRepositoryBindingStatement(projectId, currentRepository)]);
      this.bindingsByProject.set(projectId, currentRepository);
      this.dependencies.onChanged();
    });
  }
  async performDirectAction(projectId: string, action: DirectAction): Promise<ForgeResult<string>> {
    const repository = this.requireBinding(projectId);
    return this.chooseForge(repository).performDirectAction(repository, action);
  }
  findDispatchRepository(projectId: string): DispatchRepository | null {
    const boundRepository = this.findBinding(projectId);
    if (!boundRepository) return null;
    const forge = this.chooseForge(boundRepository);
    const repository = forge.chooseCurrentRepository(boundRepository);
    return { repository, buildIssueUrl: number => forge.buildIssueUrl(repository, number) };
  }
  discardProjectBinding(projectId: string) {
    this.bindingsByProject.delete(projectId);
    this.sidebar.discardProjectData(projectId);
  }
}
