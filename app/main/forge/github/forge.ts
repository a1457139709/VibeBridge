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

const buildActionArgs = (action: DirectAction) =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue'
    ? buildIssueActionArgs(action)
    : buildPullRequestActionArgs(action);

export function createGithubForge(): Forge {
  const locations = new RepositoryLocations();
  const fetchLocatingAsForgeResult = <T>(
    repository: RepositoryReference,
    read: (at: RepositoryAt) => Promise<RepositoryResponse<T>>,
  ) => catchAsForgeResult(repository.host, () => locations.fetchLocatingRepository(repository, read));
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
      return catchAsForgeResult(host, () => fetchRepositoryChoices(host, originUrl));
    },
    fetchListedRepository(repository) {
      return catchAsForgeResult(repository.host, () => fetchListedRepository(repository));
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
    runDirectAction(repository, action) {
      return catchAsForgeResult(repository.host, () =>
        locations.writeLocatingRepository(repository, async ({ host, path }) => {
          const { stdout, stderr } = await runGhForStdoutAndStderr(host, [...buildActionArgs(action), '--repo', path]);
          return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        }),
      );
    },
  };
}
