import { ForgeId, MergeMethod, type DirectAction, type RepositoryReference } from '../../../shared/forge/forge';
import type { Forge } from '../forge';
import { runGhForStdoutAndStderr, catchAsForgeResult, type RepositoryResponse, type RepositoryAt } from './client';
import { buildIssueActionArgs, fetchIssueDetail, fetchIssuePage, fetchIssuesByNumber } from './issues';
import {
  fetchPullRequestDetail,
  buildPullRequestActionArgs,
  fetchPullRequestPage,
  fetchPullRequestsByNumber,
} from './pull-requests';
import { fetchListedRepository, fetchRepositoryChoices, RepositoryLocations } from './repositories';
import { createGhRunner, type GhRunner } from './gh-runner';

const buildActionArgs = (action: DirectAction) =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue'
    ? buildIssueActionArgs(action)
    : buildPullRequestActionArgs(action);

export function createGithubForge(runner: GhRunner = createGhRunner(process.env)): Forge {
  const locations = new RepositoryLocations(runner);
  const fetchLocatingAsForgeResult = <T>(
    repository: RepositoryReference,
    read: (at: RepositoryAt) => Promise<RepositoryResponse<T>>,
  ) => catchAsForgeResult(runner, repository.host, () => locations.fetchLocatingRepository(repository, read));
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
      return catchAsForgeResult(runner, host, () => fetchRepositoryChoices(runner, host, originUrl));
    },
    fetchListedRepository(repository) {
      return catchAsForgeResult(runner, repository.host, () => fetchListedRepository(runner, repository));
    },
    chooseCurrentRepository(repository) {
      return locations.chooseCurrentRepository(repository);
    },
    buildIssueUrl(repository, number) {
      return `https://${repository.host}/${locations.chooseCurrentRepository(repository).path}/issues/${number}`;
    },
    fetchIssuePage(repository, query) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssuePage(runner, at, query));
    },
    fetchPullRequestPage(repository, query) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestPage(runner, at, query));
    },
    fetchIssuesByNumber(repository, numbers) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssuesByNumber(runner, at, numbers));
    },
    fetchPullRequestsByNumber(repository, numbers) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestsByNumber(runner, at, numbers));
    },
    fetchIssueDetail(repository, number) {
      return fetchLocatingAsForgeResult(repository, at => fetchIssueDetail(runner, at, number));
    },
    fetchPullRequestDetail(repository, number) {
      return fetchLocatingAsForgeResult(repository, at => fetchPullRequestDetail(runner, at, number));
    },
    runDirectAction(repository, action) {
      return catchAsForgeResult(runner, repository.host, () =>
        locations.writeLocatingRepository(repository, async ({ host, path }) => {
          const { stdout, stderr } = await runGhForStdoutAndStderr(runner, host, [
            ...buildActionArgs(action),
            '--repo',
            path,
          ]);
          return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        }),
      );
    },
  };
}
