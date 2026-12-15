import { nestedMessage, message } from '../../shared/messages';
import type { RepositoryChoices, RepositoryReference } from '../../shared/forge/forge';
import { currentListedReference, repositoryChoices, RepositoryListUnreadable } from './repositories';
import { defaultForge, forges } from './forges';
import type { ProjectStore } from '../persistence/storage';

export class RepositoryBindings {
  private bindings: Map<string, RepositoryReference>;
  constructor(
    stored: Record<string, RepositoryReference>,
    private store: Pick<ProjectStore, 'bind' | 'unbind'>,
  ) {
    this.bindings = new Map(Object.entries(stored));
  }
  get(projectId: string) {
    return this.bindings.get(projectId) ?? null;
  }
  view(projectId: string) {
    const repository = this.get(projectId);
    const forge = forges[repository?.forge ?? defaultForge];
    return { repository, forge: forge.presentation, capabilities: forge.capabilities };
  }
  require(projectId: string) {
    const repository = this.bindings.get(projectId);
    if (!repository) throw new Error(message('noRepositoryBound'));
    return repository;
  }
  choices(projectId: string, directory: string): Promise<RepositoryChoices> {
    return repositoryChoices(this.get(projectId), directory);
  }
  async findListed(repository: RepositoryReference) {
    return currentListedReference(repository).catch((error: unknown): never => {
      if (error instanceof RepositoryListUnreadable)
        throw new Error(message('bindListFailed', { reason: nestedMessage(error.reason) }));
      throw error;
    });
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
