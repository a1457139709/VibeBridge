import { ForgeId } from '../forge-id';
import type { RepositoryChoices, RepositoryReference } from '../repository';
import { encodeMessage } from '#packages/localization/messages';
import {
  accountQuery,
  createHostGh,
  GithubFailure,
  runGh,
  type HostGh,
  type RepositoryResponse,
  type RepositoryAt,
} from './client';
import { isSamePath } from './fields';
import type { GhRunner } from './gh-runner';

async function fetchRepositories(gh: HostGh): Promise<RepositoryReference[]> {
  const output = await runGh(gh, [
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
      return { forgeId: ForgeId.github, host: gh.host, id, path };
    });
}

function findPathInRemoteUrl(host: string, url: string) {
  const escapedHost = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = url
    .trim()
    .match(
      new RegExp(
        `^(?:(?:https?|ssh|git)://(?:[^@/]+@)?${escapedHost}(?::\\d+)?/|[^@/\\s]+@${escapedHost}:)([^/\\s]+/[^/\\s]+?)(?:\\.git)?/?$`,
        'i',
      ),
    );
  return match?.[1] ?? null;
}

function findListedRepository(path: string, repositories: RepositoryReference[]) {
  return repositories.find(repository => isSamePath(repository.path, path)) ?? null;
}

export async function fetchRepositoryChoices(gh: HostGh, originUrl: string | null): Promise<RepositoryChoices> {
  const [login, repositories] = await Promise.all([runGh(gh, accountQuery), fetchRepositories(gh)]);
  const originPath = originUrl === null ? null : findPathInRemoteUrl(gh.host, originUrl);
  return {
    account: login.trim(),
    repositories,
    origin: originPath === null ? null : findListedRepository(originPath, repositories),
  };
}

export async function fetchListedRepository(gh: HostGh, id: string) {
  return (await fetchRepositories(gh)).find(repository => repository.id === id) ?? null;
}

const buildLocationKey = ({ host, id }: RepositoryReference) => `${host}/${id}`;

export class RepositoryLocations {
  private currentPathsByLocationKey = new Map<string, string>();

  constructor(private readonly runner: GhRunner) {}

  private findRememberedPath(repository: RepositoryReference) {
    return this.currentPathsByLocationKey.get(buildLocationKey(repository)) ?? null;
  }

  chooseCurrentRepository(repository: RepositoryReference): RepositoryReference {
    return { ...repository, path: this.chooseCurrentPath(repository) };
  }

  private chooseCurrentPath(repository: RepositoryReference) {
    return this.findRememberedPath(repository) ?? repository.path;
  }

  private async fetchAndRecordPath(repository: RepositoryReference) {
    if (!/^\d+$/.test(repository.id)) throw new GithubFailure('inaccessible', '');
    const gh = createHostGh(this.runner, repository.host);
    const path = (await runGh(gh, ['api', `repositories/${repository.id}`, '--jq', '.full_name'])).trim();
    this.currentPathsByLocationKey.set(buildLocationKey(repository), path);
    return path;
  }

  private acceptAndRecordPath<T>(repository: RepositoryReference, response: RepositoryResponse<T>, path: string) {
    if (
      String(response.respondingRepository.databaseId) !== repository.id ||
      response.respondingRepository.nameWithOwner !== path
    )
      return false;
    this.currentPathsByLocationKey.set(buildLocationKey(repository), path);
    return true;
  }

  async fetchLocatingRepository<T>(
    repository: RepositoryReference,
    fetchResponse: (at: RepositoryAt) => Promise<RepositoryResponse<T>>,
  ): Promise<T> {
    const gh = createHostGh(this.runner, repository.host);
    const path = this.chooseCurrentPath(repository);
    let failureAtPath: GithubFailure | null = null;
    const response = await fetchResponse({ gh, path }).catch((error: unknown) => {
      if (!(error instanceof GithubFailure) || error.kind !== 'inaccessible') throw error;
      failureAtPath = error;
      return null;
    });
    if (response && this.acceptAndRecordPath(repository, response, path)) return response.data;
    const locatedPath = await this.fetchAndRecordPath(repository).catch((error: unknown) => {
      throw error instanceof GithubFailure && error.kind === 'inaccessible' ? (failureAtPath ?? error) : error;
    });
    if (locatedPath === path)
      throw failureAtPath ?? new GithubFailure('inaccessible', encodeMessage('otherRepositoryAnswers', { path }));
    const responseAtLocatedPath = await fetchResponse({ gh, path: locatedPath });
    if (!this.acceptAndRecordPath(repository, responseAtLocatedPath, locatedPath))
      throw new GithubFailure('inaccessible', encodeMessage('otherRepositoryAnswers', { path: locatedPath }));
    return responseAtLocatedPath.data;
  }

  async writeLocatingRepository<T>(
    repository: RepositoryReference,
    writeToRepository: (at: RepositoryAt) => Promise<T>,
  ) {
    const path = this.findRememberedPath(repository) ?? (await this.fetchAndRecordPath(repository));
    return writeToRepository({ gh: createHostGh(this.runner, repository.host), path });
  }
}
