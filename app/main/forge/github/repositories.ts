import { ForgeId, type RepositoryReference } from '../../../shared/forge/forge';
import { message } from '../../../shared/messages';
import type { BindableRepositories } from '../forge';
import { ForgeError, gh, type Answered, type RepositoryAt } from './client';
import { samePath } from './fields';

const accountQuery = ['api', 'user', '--jq', '.login'];

async function accountIfKnown(host: string) {
  try {
    return (await gh(host, accountQuery)).trim();
  } catch (error) {
    if (error instanceof ForgeError) return null;
    throw error;
  }
}

export async function withAccount<T>(host: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof ForgeError) || error.kind !== 'inaccessible') throw error;
    throw new ForgeError(error.kind, error.detail, await accountIfKnown(host));
  }
}

async function repositories(host: string): Promise<RepositoryReference[]> {
  const output = await gh(host, [
    'api',
    '--paginate',
    'user/repos?affiliation=owner,collaborator,organization_member&per_page=100',
    '--jq',
    '.[] | "\\(.id) \\(.full_name)"',
  ]);
  return output
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [id, path] = line.split(' ');
      return { forge: ForgeId.github, host, id, path };
    });
}

function remotePath(host: string, url: string) {
  const at = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = url
    .trim()
    .match(
      new RegExp(
        `^(?:(?:https?|ssh|git)://(?:[^@/]+@)?${at}(?::\\d+)?/|[^@/\\s]+@${at}:)([^/\\s]+/[^/\\s]+?)(?:\\.git)?/?$`,
        'i',
      ),
    );
  return match?.[1] ?? null;
}

function matchListedPath(path: string, listed: RepositoryReference[]) {
  return listed.find(repository => samePath(repository.path, path)) ?? null;
}

export async function repositoryChoices(host: string, originUrl: string | null): Promise<BindableRepositories> {
  const [login, listed] = await Promise.all([gh(host, accountQuery), repositories(host)]);
  const originPath = originUrl === null ? null : remotePath(host, originUrl);
  return {
    account: login.trim(),
    repositories: listed,
    origin: originPath === null ? null : matchListedPath(originPath, listed),
  };
}

export async function listedRepository({ host, id }: RepositoryReference) {
  return (await repositories(host)).find(repository => repository.id === id) ?? null;
}

const keyOf = ({ host, id }: RepositoryReference) => `${host}/${id}`;

export class RepositoryLocations {
  private currentPaths = new Map<string, string>();

  private rememberedPath(repository: RepositoryReference) {
    return this.currentPaths.get(keyOf(repository)) ?? null;
  }

  currentRepository(repository: RepositoryReference): RepositoryReference {
    return { ...repository, path: this.currentPath(repository) };
  }

  private currentPath(repository: RepositoryReference) {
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
