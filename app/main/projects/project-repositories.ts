import { message, nestedMessage } from '../../shared/messages';
import {
  forgeErrorText,
  type DirectAction,
  type ForgeDescription,
  type ForgeResult,
  type RepositoryChoices,
  type RepositoryReference,
} from '../../shared/forge/forge';
import type { ForgeSidebarEvent } from '../../shared/forge/sidebar-data';
import { ForgeSidebarData } from '../forge/forge-sidebar-data';
import { defaultForge, type Forges } from '../forge/forges';
import { readOriginUrl } from '../forge/origin';
import type { ProjectStore } from '../persistence/storage';

interface ProjectRepositoriesDependencies {
  forges: Forges;
  stored: Record<string, RepositoryReference>;
  store: Pick<ProjectStore, 'saveRepositoryBinding' | 'deleteRepositoryBinding'>;
  directory: (projectId: string) => string;
  queued: <T>(projectId: string, work: () => Promise<T>) => Promise<T>;
  changed: () => void;
  emit: (event: ForgeSidebarEvent) => void;
}

export class ProjectRepositories {
  readonly sidebar: ForgeSidebarData;
  private bindings: Map<string, RepositoryReference>;
  constructor(private dependencies: ProjectRepositoriesDependencies) {
    this.bindings = new Map(Object.entries(dependencies.stored));
    this.sidebar = new ForgeSidebarData(
      dependencies.forges,
      {
        boundRepository: projectId => this.bound(projectId),
        repositoryChoices: projectId => this.repositoryChoices(projectId),
      },
      dependencies.emit,
    );
  }
  private bound(projectId: string) {
    return this.bindings.get(projectId) ?? null;
  }
  private forgeOf(bound: RepositoryReference | null) {
    return this.dependencies.forges[bound?.forge ?? defaultForge];
  }
  private required(projectId: string) {
    const repository = this.bindings.get(projectId);
    if (!repository) throw new Error(message('noRepositoryBound'));
    return repository;
  }
  view(projectId: string): ForgeDescription & { repository: RepositoryReference | null } {
    const repository = this.bound(projectId);
    return { repository, ...this.forgeOf(repository).description };
  }
  async repositoryChoices(
    projectId: string,
    directory = this.dependencies.directory(projectId),
  ): Promise<ForgeResult<RepositoryChoices>> {
    const bound = this.bound(projectId);
    const origin = await readOriginUrl(directory);
    const forge = this.forgeOf(bound);
    return forge.fetchRepositoryChoices(bound?.host ?? forge.defaultHost, origin);
  }
  async bind(projectId: string, repository: RepositoryReference) {
    const forge = this.forgeOf(repository);
    const listing = await forge.fetchListedRepository(repository);
    if (!listing.ok) {
      const reason = forgeErrorText(listing.error, forge.description.forge.cli);
      throw new Error(message('bindListFailed', { reason: nestedMessage(reason) }));
    }
    const listed = listing.value;
    if (!listed) throw new Error(message('repositoryNotListed'));
    await this.dependencies.queued(projectId, async () => {
      await this.dependencies.store.saveRepositoryBinding(projectId, listed);
      this.bindings.set(projectId, listed);
      this.sidebar.discardProject(projectId);
      this.dependencies.changed();
    });
  }
  unbind(projectId: string) {
    return this.dependencies.queued(projectId, async () => {
      await this.dependencies.store.deleteRepositoryBinding(projectId);
      this.bindings.delete(projectId);
      this.sidebar.discardProject(projectId);
      this.dependencies.changed();
    });
  }
  correctBindingPath(projectId: string) {
    return this.dependencies.queued(projectId, async () => {
      const bound = this.bound(projectId);
      if (!bound) return;
      const current = this.forgeOf(bound).toCurrentRepository(bound);
      if (current.path === bound.path) return;
      await this.dependencies.store.saveRepositoryBinding(projectId, current);
      this.bindings.set(projectId, current);
      this.dependencies.changed();
    });
  }
  async act(projectId: string, action: DirectAction): Promise<ForgeResult<string>> {
    const repository = this.required(projectId);
    return this.forgeOf(repository).runDirectAction(repository, action);
  }
  buildDispatchRepository(projectId: string): {
    repository: RepositoryReference;
    issueUrl: (number: number) => string;
  } {
    const bound = this.required(projectId);
    const forge = this.forgeOf(bound);
    const repository = forge.toCurrentRepository(bound);
    return { repository, issueUrl: number => forge.buildIssueUrl(repository, number) };
  }
  forget(projectId: string) {
    this.bindings.delete(projectId);
    this.sidebar.discardProject(projectId);
  }
}
