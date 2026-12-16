import { message } from '../../shared/messages';
import type {
  DirectAction,
  DirectActionResult,
  ForgeDescription,
  RepositoryChoices,
  RepositoryReference,
} from '../../shared/forge/forge';
import type { ForgeSidebarEvent } from '../../shared/forge/sidebar-data';
import type { ForgeAccess } from '../forge/forge-access';
import { ForgeSidebarData } from '../forge/forge-sidebar-data';
import { defaultForge } from '../forge/forges';
import { originUrl } from '../forge/origin';
import type { ProjectStore } from '../persistence/storage';

interface ProjectRepositoriesDependencies {
  forgeAccess: ForgeAccess;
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
      dependencies.forgeAccess,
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
  private required(projectId: string) {
    const repository = this.bindings.get(projectId);
    if (!repository) throw new Error(message('noRepositoryBound'));
    return repository;
  }
  view(projectId: string): ForgeDescription & { repository: RepositoryReference | null } {
    const repository = this.bound(projectId);
    return { repository, ...this.dependencies.forgeAccess.describe(repository?.forge ?? defaultForge) };
  }
  repositoryChoices(projectId: string, directory = this.dependencies.directory(projectId)): Promise<RepositoryChoices> {
    const bound = this.bound(projectId);
    return originUrl(directory).then(origin => this.dependencies.forgeAccess.repositoryChoices(bound, origin));
  }
  async bind(projectId: string, repository: RepositoryReference) {
    const listed = await this.dependencies.forgeAccess.listedRepository(repository);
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
      const current = this.dependencies.forgeAccess.currentRepository(bound);
      if (current.path === bound.path) return;
      await this.dependencies.store.bind(projectId, current);
      this.bindings.set(projectId, current);
      this.dependencies.changed();
    });
  }
  async act(projectId: string, action: DirectAction): Promise<DirectActionResult> {
    return this.dependencies.forgeAccess.directAction(this.required(projectId), action);
  }
  dispatchTarget(projectId: string): { repository: RepositoryReference; issueUrl: (number: number) => string } {
    const repository = this.dependencies.forgeAccess.currentRepository(this.required(projectId));
    return { repository, issueUrl: number => this.dependencies.forgeAccess.issueUrl(repository, number) };
  }
  forget(projectId: string) {
    this.bindings.delete(projectId);
    this.sidebar.forget(projectId);
  }
}
