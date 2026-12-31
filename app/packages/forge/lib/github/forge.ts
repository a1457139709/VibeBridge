import { ForgeId } from '../forge-id';
import type { RepositoryReference } from '../repository';
import { MergeMethod } from '../pull-request';
import type { DirectAction } from '../direct-action';
import type { Forge } from '../forge';
import {
  runGhForStdoutAndStderr,
  catchAsForgeResult,
  createHostGh,
  type RepositoryResponse,
  type RepositoryAt,
} from './client';
import { buildIssueActionArgs, fetchIssueDetail, fetchIssuePage, fetchIssuesByNumber } from './issues';
import {
  fetchPullRequestDetail,
  buildPullRequestActionArgs,
  fetchPullRequestPage,
  fetchPullRequestsByNumber,
} from './pull-requests';
import { fetchListedRepository, fetchRepositoryChoices, RepositoryLocations } from './repositories';
import type { GhRunner } from './gh-runner';

const buildActionArgs = (action: DirectAction) =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue'
    ? buildIssueActionArgs(action)
    : buildPullRequestActionArgs(action);

export function createGithubForge(runner: GhRunner): Forge {
  const locations = new RepositoryLocations(runner);
  const fetchLocatingAsForgeResult = <T>(
    repository: RepositoryReference,
    fetchResponse: (at: RepositoryAt) => Promise<RepositoryResponse<T>>,
  ) =>
    catchAsForgeResult(createHostGh(runner, repository.host), () =>
      locations.fetchLocatingRepository(repository, fetchResponse),
    );
  return {
    id: ForgeId.github,
    defaultHost: 'github.com',
    description: {
      forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
      capabilities: {
        subIssues: true,
        prerequisites: true,
        requiredChecks: true,
        mergeQueue: true,
        mergeMethods: [MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase],
      },
    },
    fetchRepositoryChoices(host, originUrl) {
      const gh = createHostGh(runner, host);
      return catchAsForgeResult(gh, () => fetchRepositoryChoices(gh, originUrl));
    },
    fetchListedRepository(repository) {
      const gh = createHostGh(runner, repository.host);
      return catchAsForgeResult(gh, () => fetchListedRepository(gh, repository.id));
    },
    chooseCurrentRepository(repository) {
      return locations.chooseCurrentRepository(repository);
    },
    buildIssueUrl(repository, number) {
      return `https://${repository.host}/${locations.chooseCurrentRepository(repository).path}/issues/${number}`;
    },
    fetchIssuePage(repository, query) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssuePage(at, query));
    },
    fetchPullRequestPage(repository, query) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestPage(at, query));
    },
    fetchIssuesByNumber(repository, numbers) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssuesByNumber(at, numbers));
    },
    fetchPullRequestsByNumber(repository, numbers) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestsByNumber(at, numbers));
    },
    fetchIssueDetail(repository, number) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssueDetail(at, number));
    },
    fetchPullRequestDetail(repository, number) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestDetail(at, number));
    },
    performDirectAction(repository, action) {
      return catchAsForgeResult(createHostGh(runner, repository.host), () =>
        locations.writeLocatingRepository(repository, async ({ gh, path }) => {
          const { stdout, stderr } = await runGhForStdoutAndStderr(gh, [...buildActionArgs(action), '--repo', path]);
          return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        }),
      );
    },
  };
}
