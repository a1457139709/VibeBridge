import { message } from '../../shared/messages';
import type { RepositoryReference } from '../../shared/forge/forge';
import { defaultForge } from './forges';
import type { ForgeAccess } from './forge-access';
import type { ProjectStore } from '../persistence/storage';

export class RepositoryBindings {
  private bindings: Map<string, RepositoryReference>;
  constructor(
    stored: Record<string, RepositoryReference>,
    private store: Pick<ProjectStore, 'bind' | 'unbind'>,
    private forgeAccess: Pick<ForgeAccess, 'presentation'>,
  ) {
    this.bindings = new Map(Object.entries(stored));
  }
  get(projectId: string) {
    return this.bindings.get(projectId) ?? null;
  }
  view(projectId: string) {
    const repository = this.get(projectId);
    return { repository, ...this.forgeAccess.presentation(repository?.forge ?? defaultForge) };
  }
  require(projectId: string) {
    const repository = this.bindings.get(projectId);
    if (!repository) throw new Error(message('noRepositoryBound'));
    return repository;
  }
  async bind(projectId: string, repository: RepositoryReference) {
    await this.store.bind(projectId, repository);
    this.bindings.set(projectId, repository);
  }
  async unbind(projectId: string) {
    await this.store.unbind(projectId);
    this.bindings.delete(projectId);
  }
  forget(projectId: string) {
    this.bindings.delete(projectId);
  }
}
