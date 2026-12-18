import { ForgeId, type RepositoryChoices, type RepositoryReference } from '../../../shared/forge/forge';
import { encodeMessage } from '../../../shared/messages';
import { accountQuery, GithubFailure, runGh, type RepositoryResponse, type RepositoryAt } from './client';
import { isSamePath } from './fields';
import type { GhRunner } from './gh-runner';

async function fetchRepositories(runner: GhRunner, host: string): Promise<RepositoryReference[]> {
  const output = await runGh(runner, host, [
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

function findPathInRemoteUrl(host: string, url: string) {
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

function findListedRepository(path: string, listed: RepositoryReference[]) {
  return listed.find(repository => isSamePath(repository.path, path)) ?? null;
}

export async function fetchRepositoryChoices(
  runner: GhRunner,
  host: string,
  originUrl: string | null,
): Promise<RepositoryChoices> {
  const [login, listed] = await Promise.all([runGh(runner, host, accountQuery), fetchRepositories(runner, host)]);
  const originPath = originUrl === null ? null : findPathInRemoteUrl(host, originUrl);
  return {
    account: login.trim(),
    repositories: listed,
    origin: originPath === null ? null : findListedRepository(originPath, listed),
  };
}

export async function fetchListedRepository(runner: GhRunner, { host, id }: RepositoryReference) {
  return (await fetchRepositories(runner, host)).find(repository => repository.id === id) ?? null;
}

const buildLocationKey = ({ host, id }: RepositoryReference) => `${host}/${id}`;

export class RepositoryLocations {
  private currentPaths = new Map<string, string>();

  constructor(private readonly runner: GhRunner) {}

  private findRememberedPath(repository: RepositoryReference) {
    return this.currentPaths.get(buildLocationKey(repository)) ?? null;
  }

  chooseCurrentRepository(repository: RepositoryReference): RepositoryReference {
    return { ...repository, path: this.chooseCurrentPath(repository) };
  }

  private chooseCurrentPath(repository: RepositoryReference) {
    return this.findRememberedPath(repository) ?? repository.path;
  }

  private async fetchAndRecordPath(repository: RepositoryReference) {
    if (!/^\d+$/.test(repository.id)) throw new GithubFailure('inaccessible', '');
    const path = (
      await runGh(this.runner, repository.host, ['api', `repositories/${repository.id}`, '--jq', '.full_name'])
    ).trim();
    this.currentPaths.set(buildLocationKey(repository), path);
    return path;
  }

  private acceptAndRecordPath<T>(repository: RepositoryReference, response: RepositoryResponse<T>, path: string) {
    if (
      String(response.respondingRepository.databaseId) !== repository.id ||
      response.respondingRepository.nameWithOwner !== path
    )
      return false;
    this.currentPaths.set(buildLocationKey(repository), path);
    return true;
  }

  async fetchLocatingRepository<T>(
    repository: RepositoryReference,
    read: (at: RepositoryAt) => Promise<RepositoryResponse<T>>,
  ): Promise<T> {
    const { host } = repository;
    const path = this.chooseCurrentPath(repository);
    let notAtPath: GithubFailure | null = null;
    const response = await read({ host, path }).catch((error: unknown) => {
      if (!(error instanceof GithubFailure) || error.kind !== 'inaccessible') throw error;
      notAtPath = error;
      return null;
    });
    if (response && this.acceptAndRecordPath(repository, response, path)) return response.data;
    const located = await this.fetchAndRecordPath(repository).catch((error: unknown) => {
      throw error instanceof GithubFailure && error.kind === 'inaccessible' ? (notAtPath ?? error) : error;
    });
    if (located === path)
      throw notAtPath ?? new GithubFailure('inaccessible', encodeMessage('otherRepositoryAnswers', { path }));
    const again = await read({ host, path: located });
    if (!this.acceptAndRecordPath(repository, again, located))
      throw new GithubFailure('inaccessible', encodeMessage('otherRepositoryAnswers', { path: located }));
    return again.data;
  }

  async writeLocatingRepository<T>(repository: RepositoryReference, write: (at: RepositoryAt) => Promise<T>) {
    const path = this.findRememberedPath(repository) ?? (await this.fetchAndRecordPath(repository));
    return write({ host: repository.host, path });
  }
}
