import { z } from 'zod';
import type { RepositoryReference } from '../../shared/forge/forge';
import { message } from '../../shared/messages';
import { ForgeError } from './forge';
import { gh } from './github-cli';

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

const currentPaths = new Map<string, string>();
const keyOf = ({ host, id }: RepositoryReference) => `${host}/${id}`;

const rememberedPath = (repository: RepositoryReference) => currentPaths.get(keyOf(repository)) ?? null;
export const currentPath = (repository: RepositoryReference) => rememberedPath(repository) ?? repository.path;

async function locate(repository: RepositoryReference) {
  if (!/^\d+$/.test(repository.id)) throw new ForgeError('inaccessible', '');
  const path = (await gh(repository.host, ['api', `repositories/${repository.id}`, '--jq', '.full_name'])).trim();
  currentPaths.set(keyOf(repository), path);
  return path;
}

function acceptAndRecordPath<T>(repository: RepositoryReference, answered: Answered<T>, path: string) {
  if (String(answered.answeredBy.databaseId) !== repository.id || answered.answeredBy.nameWithOwner !== path)
    return false;
  currentPaths.set(keyOf(repository), path);
  return true;
}

export async function readLocated<T>(
  repository: RepositoryReference,
  read: (at: RepositoryAt) => Promise<Answered<T>>,
): Promise<T> {
  const { host } = repository;
  const path = currentPath(repository);
  let notAtPath: ForgeError | null = null;
  const answered = await read({ host, path }).catch((error: unknown) => {
    if (!(error instanceof ForgeError) || error.kind !== 'inaccessible') throw error;
    notAtPath = error;
    return null;
  });
  if (answered && acceptAndRecordPath(repository, answered, path)) return answered.data;
  const located = await locate(repository).catch((error: unknown) => {
    throw error instanceof ForgeError && error.kind === 'inaccessible' ? (notAtPath ?? error) : error;
  });
  if (located === path) throw notAtPath ?? new ForgeError('inaccessible', message('otherRepositoryAnswers', { path }));
  const again = await read({ host, path: located });
  if (!acceptAndRecordPath(repository, again, located))
    throw new ForgeError('inaccessible', message('otherRepositoryAnswers', { path: located }));
  return again.data;
}

export async function writeLocated<T>(repository: RepositoryReference, write: (at: RepositoryAt) => Promise<T>) {
  const path = rememberedPath(repository) ?? (await locate(repository));
  return write({ host: repository.host, path });
}
