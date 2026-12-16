import { z } from 'zod';
import type { RepositoryReference } from '../../../shared/forge/forge';
import { message } from '../../../shared/messages';
import { ForgeError } from '../forge';
import { gh } from './client';

export const answeringFields = 'databaseId nameWithOwner';
export const answeringSchema = { databaseId: z.number(), nameWithOwner: z.string() };

export interface RepositoryAt {
  host: string;
  path: string;
}

export interface Answered<T> {
  answeredBy: { databaseId: number; nameWithOwner: string };
  data: T;
}

const keyOf = ({ host, id }: RepositoryReference) => `${host}/${id}`;

export class RepositoryLocations {
  private currentPaths = new Map<string, string>();

  private rememberedPath(repository: RepositoryReference) {
    return this.currentPaths.get(keyOf(repository)) ?? null;
  }

  currentPath(repository: RepositoryReference) {
    return this.rememberedPath(repository) ?? repository.path;
  }

  private async locate(repository: RepositoryReference) {
    if (!/^\d+$/.test(repository.id)) throw new ForgeError('inaccessible', '');
    const path = (await gh(repository.host, ['api', `repositories/${repository.id}`, '--jq', '.full_name'])).trim();
    this.currentPaths.set(keyOf(repository), path);
    return path;
  }

  private acceptAndRecordPath<T>(repository: RepositoryReference, answered: Answered<T>, path: string) {
    if (String(answered.answeredBy.databaseId) !== repository.id || answered.answeredBy.nameWithOwner !== path)
      return false;
    this.currentPaths.set(keyOf(repository), path);
    return true;
  }

  async readLocated<T>(repository: RepositoryReference, read: (at: RepositoryAt) => Promise<Answered<T>>): Promise<T> {
    const { host } = repository;
    const path = this.currentPath(repository);
    let notAtPath: ForgeError | null = null;
    const answered = await read({ host, path }).catch((error: unknown) => {
      if (!(error instanceof ForgeError) || error.kind !== 'inaccessible') throw error;
      notAtPath = error;
      return null;
    });
    if (answered && this.acceptAndRecordPath(repository, answered, path)) return answered.data;
    const located = await this.locate(repository).catch((error: unknown) => {
      throw error instanceof ForgeError && error.kind === 'inaccessible' ? (notAtPath ?? error) : error;
    });
    if (located === path)
      throw notAtPath ?? new ForgeError('inaccessible', message('otherRepositoryAnswers', { path }));
    const again = await read({ host, path: located });
    if (!this.acceptAndRecordPath(repository, again, located))
      throw new ForgeError('inaccessible', message('otherRepositoryAnswers', { path: located }));
    return again.data;
  }

  async writeLocated<T>(repository: RepositoryReference, write: (at: RepositoryAt) => Promise<T>) {
    const path = this.rememberedPath(repository) ?? (await this.locate(repository));
    return write({ host: repository.host, path });
  }
}
