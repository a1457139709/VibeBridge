import { message, nestedMessage } from '../../shared/messages';
import type {
  DirectAction,
  ForgeDescription,
  ForgeResult,
  RepositoryChoices,
  RepositoryReference,
} from '../../shared/forge/forge';
import type { ForgeSidebarEvent } from '../../shared/forge/sidebar-data';
import { ForgeSidebarData } from '../forge/forge-sidebar-data';
import { defaultForge, type Forges } from '../forge/forges';
import { originUrl } from '../forge/origin';
import type { ProjectStore } from '../persistence/storage';

interface ProjectRepositoriesDependencies {
  forges: Forges;
  stored: Record<string, RepositoryReference>;
  store: Pick<ProjectStore, 'bind' | 'unbind'>;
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
  repositoryChoices(
    projectId: string,
    directory = this.dependencies.directory(projectId),
  ): Promise<ForgeResult<RepositoryChoices>> {
    const bound = this.bound(projectId);
    const forge = this.forgeOf(bound);
    return originUrl(directory).then(origin => forge.repositoryChoices(bound?.host ?? forge.defaultHost, origin));
  }
  async bind(projectId: string, repository: RepositoryReference) {
    const forge = this.forgeOf(repository);
    const found = await forge.listedRepository(repository);
    if (!found.ok)
      throw new Error(
        message('bindListFailed', {
          reason: nestedMessage(
            found.error.kind === 'notInstalled'
              ? message('forgeNotInstalled', { cli: forge.description.forge.cli })
              : found.error.detail,
          ),
        }),
      );
    const listed = found.value;
    if (!listed) throw new Error(message('repositoryNotListed'));
    await this.dependencies.queued(projectId, async () => {
      await this.dependencies.store.bind(projectId, listed);
      this.bindings.set(projectId, listed);
      this.sidebar.forget(projectId);
      this.dependencies.changed();
    });
  }
  unbind(projectId: string) {
    return this.dependencies.queued(projectId, async () => {
      await this.dependencies.store.unbind(projectId);
      this.bindings.delete(projectId);
      this.sidebar.forget(projectId);
      this.dependencies.changed();
    });
  }
  correctBindingPath(projectId: string) {
    return this.dependencies.queued(projectId, async () => {
      const bound = this.bound(projectId);
      if (!bound) return;
      const current = this.forgeOf(bound).currentRepository(bound);
      if (current.path === bound.path) return;
      await this.dependencies.store.bind(projectId, current);
      this.bindings.set(projectId, current);
      this.dependencies.changed();
    });
  }
  async act(projectId: string, action: DirectAction): Promise<ForgeResult<string>> {
    const repository = this.required(projectId);
    return this.forgeOf(repository).act(repository, action);
  }
  dispatchTarget(projectId: string): { repository: RepositoryReference; issueUrl: (number: number) => string } {
    const bound = this.required(projectId);
    const forge = this.forgeOf(bound);
    const repository = forge.currentRepository(bound);
    return { repository, issueUrl: number => forge.issueUrl(repository, number) };
  }
  forget(projectId: string) {
    this.bindings.delete(projectId);
    this.sidebar.forget(projectId);
  }
}
