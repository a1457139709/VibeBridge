import { ForgeId, type RepositoryChoices, type RepositoryReference } from '../../../shared/forge/forge';
import { message } from '../../../shared/messages';
import { account, gh, GithubFailure, type Answered, type RepositoryAt } from './client';
import { samePath } from './fields';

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
    if (!/^\d+$/.test(repository.id)) throw new GithubFailure('inaccessible', '');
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
    let notAtPath: GithubFailure | null = null;
    const answered = await read({ host, path }).catch((error: unknown) => {
      if (!(error instanceof GithubFailure) || error.kind !== 'inaccessible') throw error;
      notAtPath = error;
      return null;
    });
    if (answered && this.acceptAndRecordPath(repository, answered, path)) return answered.data;
    const located = await this.locate(repository).catch((error: unknown) => {
      throw error instanceof GithubFailure && error.kind === 'inaccessible' ? (notAtPath ?? error) : error;
    });
    if (located === path)
      throw notAtPath ?? new GithubFailure('inaccessible', message('otherRepositoryAnswers', { path }));
    const again = await read({ host, path: located });
    if (!this.acceptAndRecordPath(repository, again, located))
      throw new GithubFailure('inaccessible', message('otherRepositoryAnswers', { path: located }));
    return again.data;
  }

  async writeLocated<T>(repository: RepositoryReference, write: (at: RepositoryAt) => Promise<T>) {
    const path = this.rememberedPath(repository) ?? (await this.locate(repository));
    return write({ host: repository.host, path });
  }
}

async function repositories(host: string): Promise<RepositoryReference[]> {
  const listed = await gh(host, [
    'api',
    '--paginate',
    'user/repos?affiliation=owner,collaborator,organization_member&per_page=100',
    '--jq',
    '.[] | "\\(.id) \\(.full_name)"',
  ]);
  return listed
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

export async function repositoryChoices(host: string, originUrl: string | null): Promise<RepositoryChoices> {
  const [signedIn, listed] = await Promise.all([account(host), repositories(host)]);
  const originPath = originUrl === null ? null : remotePath(host, originUrl);
  return {
    account: signedIn,
    repositories: listed,
    origin: originPath === null ? null : (listed.find(item => samePath(item.path, originPath)) ?? null),
  };
}

export async function listedRepository({ host, id }: RepositoryReference) {
  return (await repositories(host)).find(item => item.id === id) ?? null;
}
