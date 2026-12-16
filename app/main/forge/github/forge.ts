import { ForgeId, MergeMethod, type DirectAction } from '../../../shared/forge/forge';
import type { Forge } from '../forge';
import { ghOutput } from './client';
import { issueActionArgs, issueDetail, issuePage, issuesByNumber } from './issues';
import { fetchPullRequestDetail, pullRequestActionArgs, pullRequestPage, pullRequestsByNumber } from './pull-requests';
import { account, matchListedPath, remotePath, repositories, RepositoryLocations } from './repositories';

const actionArgs = (action: DirectAction) =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue'
    ? issueActionArgs(action)
    : pullRequestActionArgs(action);

export function createGithub(): Forge {
  const locations = new RepositoryLocations();
  return {
    id: ForgeId.github,
    defaultHost: 'github.com',
    presentation: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
    capabilities: {
      subIssues: true,
      blocking: true,
      requiredChecks: true,
      mergeQueue: true,
      mergeMethods: [MergeMethod.merge, MergeMethod.squash, MergeMethod.rebase],
    },
    account,
    repositories,
    remotePath,
    issueUrl(repository, number) {
      return `https://${repository.host}/${locations.currentPath(repository)}/issues/${number}`;
    },
    currentPath(repository) {
      return locations.currentPath(repository);
    },
    matchListedPath,
    issues(repository, query) {
      return locations.readLocated(repository, at => issuePage(at, query));
    },
    pullRequests(repository, query) {
      return locations.readLocated(repository, at => pullRequestPage(at, query));
    },
    issuesByNumber(repository, numbers) {
      return locations.readLocated(repository, at => issuesByNumber(at, numbers));
    },
    pullRequestsByNumber(repository, numbers) {
      return locations.readLocated(repository, at => pullRequestsByNumber(at, numbers));
    },
    issue(repository, number) {
      return locations.readLocated(repository, at => issueDetail(at, number));
    },
    pullRequest(repository, number) {
      return locations.readLocated(repository, at => fetchPullRequestDetail(at, number));
    },
    act(repository, action) {
      return locations.writeLocated(repository, async ({ host, path }) => {
        const { stdout, stderr } = await ghOutput(host, [...actionArgs(action), '--repo', path]);
        return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      });
    },
  };
}
