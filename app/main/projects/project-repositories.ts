import { encodeMessage, toNestedMessage } from '../../packages/localization/messages';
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
import type { Database, StoredProject } from '../../packages/persistence/main';
import {
  buildDeleteRepositoryBindingStatement,
  buildSaveRepositoryBindingStatement,
  readRepositoryBindings,
} from './repository-binding-storage';

interface ProjectRepositoriesDependencies {
  forges: Forges;
  database: Database;
  directory: (projectId: string) => string;
  enqueueProjectOperation: <T>(projectId: string, work: () => Promise<T>) => Promise<T>;
  changed: () => void;
  emit: (event: ForgeSidebarEvent) => void;
}

export class ProjectRepositories {
  readonly sidebar: ForgeSidebarData;
  private bindings = new Map<string, RepositoryReference>();
  constructor(private dependencies: ProjectRepositoriesDependencies) {
    this.sidebar = new ForgeSidebarData(
      dependencies.forges,
      {
        boundRepository: projectId => this.findBinding(projectId),
        repositoryChoices: projectId => this.fetchRepositoryChoices(projectId),
      },
      dependencies.emit,
    );
  }
  async restoreBindings(projects: StoredProject[]) {
    this.bindings = await readRepositoryBindings(this.dependencies.database, projects);
  }
  private findBinding(projectId: string) {
    return this.bindings.get(projectId) ?? null;
  }
  private chooseForge(bound: RepositoryReference | null) {
    return this.dependencies.forges[bound?.forge ?? defaultForge];
  }
  private requireBinding(projectId: string) {
    const repository = this.bindings.get(projectId);
    if (!repository) throw new Error(encodeMessage('noRepositoryBound'));
    return repository;
  }
  buildRepositoryView(projectId: string): ForgeDescription & { repository: RepositoryReference | null } {
    const repository = this.findBinding(projectId);
    return { repository, ...this.chooseForge(repository).description };
  }
  async fetchRepositoryChoices(
    projectId: string,
    directory = this.dependencies.directory(projectId),
  ): Promise<ForgeResult<RepositoryChoices>> {
    const bound = this.findBinding(projectId);
    const origin = await readOriginUrl(directory);
    const forge = this.chooseForge(bound);
    return forge.fetchRepositoryChoices(bound?.host ?? forge.defaultHost, origin);
  }
  async bind(projectId: string, repository: RepositoryReference) {
    const forge = this.chooseForge(repository);
    const listing = await forge.fetchListedRepository(repository);
    if (!listing.ok) {
      const reason = forgeErrorText(listing.error, forge.description.forge.cli);
      throw new Error(encodeMessage('bindListFailed', { reason: toNestedMessage(reason) }));
    }
    const listed = listing.value;
    if (!listed) throw new Error(encodeMessage('repositoryNotListed'));
    await this.dependencies.enqueueProjectOperation(projectId, async () => {
      await this.dependencies.database.write([buildSaveRepositoryBindingStatement(projectId, listed)]);
      this.bindings.set(projectId, listed);
      this.sidebar.discardProject(projectId);
      this.dependencies.changed();
    });
  }
  unbind(projectId: string) {
    return this.dependencies.enqueueProjectOperation(projectId, async () => {
      await this.dependencies.database.write([buildDeleteRepositoryBindingStatement(projectId)]);
      this.bindings.delete(projectId);
      this.sidebar.discardProject(projectId);
      this.dependencies.changed();
    });
  }
  correctBindingPath(projectId: string) {
    return this.dependencies.enqueueProjectOperation(projectId, async () => {
      const bound = this.findBinding(projectId);
      if (!bound) return;
      const current = this.chooseForge(bound).chooseCurrentRepository(bound);
      if (current.path === bound.path) return;
      await this.dependencies.database.write([buildSaveRepositoryBindingStatement(projectId, current)]);
      this.bindings.set(projectId, current);
      this.dependencies.changed();
    });
  }
  async runDirectAction(projectId: string, action: DirectAction): Promise<ForgeResult<string>> {
    const repository = this.requireBinding(projectId);
    return this.chooseForge(repository).runDirectAction(repository, action);
  }
  requireDispatchRepository(projectId: string): {
    repository: RepositoryReference;
    issueUrl: (number: number) => string;
  } {
    const bound = this.requireBinding(projectId);
    const forge = this.chooseForge(bound);
    const repository = forge.chooseCurrentRepository(bound);
    return { repository, issueUrl: number => forge.buildIssueUrl(repository, number) };
  }
  discardProjectBinding(projectId: string) {
    this.bindings.delete(projectId);
    this.sidebar.discardProject(projectId);
  }
}
