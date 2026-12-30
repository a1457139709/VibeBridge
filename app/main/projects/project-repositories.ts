import { encodeMessage, toNestedMessage } from '#shared/messages';
import {
  toForgeErrorMessage,
  type DirectAction,
  type ForgeDescription,
  type ForgeResult,
  type RepositoryChoices,
  type RepositoryReference,
} from '#packages/forge/domain';
import { defaultForgeId, type Forges } from '#packages/forge/index';
import { readOriginUrl } from '#packages/forge/origin';
import type { Database } from '#packages/persistence/index';
import type { DispatchRepository } from '#packages/dispatch/index';
import type { PendingWrite } from '#shared/pending-write';
import type { StoredProject } from '#shared/project-data';
import {
  buildDeleteRepositoryBindingStatement,
  buildSaveRepositoryBindingStatement,
  readRepositoryBindings,
} from './repository-binding-storage';

interface ProjectRepositoriesDependencies {
  forges: Forges;
  database: Database;
  requireProjectDirectory: (projectId: string) => string;
}

export class ProjectRepositories {
  private bindingsByProject = new Map<string, RepositoryReference>();
  constructor(private dependencies: ProjectRepositoriesDependencies) {}
  async restoreBindings(projects: StoredProject[]) {
    this.bindingsByProject = await readRepositoryBindings(this.dependencies.database, projects);
  }
  findBinding(projectId: string) {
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
  async fetchListedRepository(repository: RepositoryReference) {
    const forge = this.chooseForge(repository);
    const listing = await forge.fetchListedRepository(repository);
    if (!listing.ok) {
      const reason = toForgeErrorMessage(listing.error, forge.description.forge.cli);
      throw new Error(encodeMessage('bindListFailed', { reason: toNestedMessage(reason) }));
    }
    if (!listing.value) throw new Error(encodeMessage('repositoryNotListed'));
    return listing.value;
  }
  async saveBinding(projectId: string, repository: RepositoryReference) {
    await this.dependencies.database.write([buildSaveRepositoryBindingStatement(projectId, repository)]);
    this.bindingsByProject.set(projectId, repository);
  }
  async deleteBinding(projectId: string) {
    await this.dependencies.database.write([buildDeleteRepositoryBindingStatement(projectId)]);
    this.bindingsByProject.delete(projectId);
  }
  async correctBindingPath(projectId: string): Promise<{ corrected: boolean }> {
    const boundRepository = this.findBinding(projectId);
    if (!boundRepository) return { corrected: false };
    const currentRepository = this.chooseForge(boundRepository).chooseCurrentRepository(boundRepository);
    if (currentRepository.path === boundRepository.path) return { corrected: false };
    await this.saveBinding(projectId, currentRepository);
    return { corrected: true };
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
  prepareDeletion(projectId: string): PendingWrite {
    return {
      statements: [buildDeleteRepositoryBindingStatement(projectId)],
      applyToMemory: () => {
        this.bindingsByProject.delete(projectId);
      },
    };
  }
}
