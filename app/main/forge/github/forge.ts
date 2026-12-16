import { ForgeId, MergeMethod, type DirectAction, type RepositoryReference } from '../../../shared/forge/forge';
import type { Forge } from '../forge';
import { ghOutput, settled, type Answered, type RepositoryAt } from './client';
import { issueActionArgs, issueDetail, issuePage, issuesByNumber } from './issues';
import { fetchPullRequestDetail, pullRequestActionArgs, pullRequestPage, pullRequestsByNumber } from './pull-requests';
import { listedRepository, repositoryChoices, RepositoryLocations } from './repositories';

const actionArgs = (action: DirectAction) =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue'
    ? issueActionArgs(action)
    : pullRequestActionArgs(action);

export function createGithub(): Forge {
  const locations = new RepositoryLocations();
  const readSettled = <T>(repository: RepositoryReference, read: (at: RepositoryAt) => Promise<Answered<T>>) =>
    settled(repository.host, () => locations.readLocated(repository, read));
  return {
    id: ForgeId.github,
    defaultHost: 'github.com',
    description: {
      forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
      capabilities: {
        subIssues: true,
        blocking: true,
        requiredChecks: true,
        mergeQueue: true,
        mergeMethods: [MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase],
      },
    },
    repositoryChoices(host, originUrl) {
      return settled(host, () => repositoryChoices(host, originUrl));
    },
    listedRepository(repository) {
      return settled(repository.host, () => listedRepository(repository));
    },
    currentRepository(repository) {
      return locations.currentRepository(repository);
    },
    issueUrl(repository, number) {
      return `https://${repository.host}/${locations.currentRepository(repository).path}/issues/${number}`;
    },
    issues(repository, query) {
      return readSettled(repository, at => issuePage(at, query));
    },
    pullRequests(repository, query) {
      return readSettled(repository, at => pullRequestPage(at, query));
    },
    issuesByNumber(repository, numbers) {
      return readSettled(repository, at => issuesByNumber(at, numbers));
    },
    pullRequestsByNumber(repository, numbers) {
      return readSettled(repository, at => pullRequestsByNumber(at, numbers));
    },
    issue(repository, number) {
      return readSettled(repository, at => issueDetail(at, number));
    },
    pullRequest(repository, number) {
      return readSettled(repository, at => fetchPullRequestDetail(at, number));
    },
    act(repository, action) {
      return settled(repository.host, () =>
        locations.writeLocated(repository, async ({ host, path }) => {
          const { stdout, stderr } = await ghOutput(host, [...actionArgs(action), '--repo', path]);
          return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        }),
      );
    },
  };
}
