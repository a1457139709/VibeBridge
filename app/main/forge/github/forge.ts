import { ForgeId, MergeMethod, type DirectAction } from '../../../shared/forge/forge';
import type { Forge } from '../forge';
import { ghOutput, settled } from './client';
import { listedRepository, RepositoryLocations, repositoryChoices } from './repositories';
import { issueActionArgs, issueDetail, issuePage, issuesByNumber, type IssueAction } from './issues';
import { fetchPullRequestDetail, pullRequestActionArgs, pullRequestPage, pullRequestsByNumber } from './pull-requests';

const issueAction = (action: DirectAction): action is IssueAction =>
  action.kind === 'closeIssue' || action.kind === 'reopenIssue';
const actionArgs = (action: DirectAction) =>
  issueAction(action) ? issueActionArgs(action) : pullRequestActionArgs(action);

export function createGithub(): Forge {
  const locations = new RepositoryLocations();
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
    listedRepository(reference) {
      return settled(reference.host, () => listedRepository(reference));
    },
    currentRepository(reference) {
      return { ...reference, path: locations.currentPath(reference) };
    },
    issueUrl(reference, number) {
      return `https://${reference.host}/${locations.currentPath(reference)}/issues/${number}`;
    },
    issues(reference, query) {
      return settled(reference.host, () => locations.readLocated(reference, at => issuePage(at, query)));
    },
    pullRequests(reference, query) {
      return settled(reference.host, () => locations.readLocated(reference, at => pullRequestPage(at, query)));
    },
    issuesByNumber(reference, numbers) {
      return settled(reference.host, () => locations.readLocated(reference, at => issuesByNumber(at, numbers)));
    },
    pullRequestsByNumber(reference, numbers) {
      return settled(reference.host, () => locations.readLocated(reference, at => pullRequestsByNumber(at, numbers)));
    },
    issue(reference, number) {
      return settled(reference.host, () => locations.readLocated(reference, at => issueDetail(at, number)));
    },
    pullRequest(reference, number) {
      return settled(reference.host, () => locations.readLocated(reference, at => fetchPullRequestDetail(at, number)));
    },
    act(reference, action) {
      return settled(reference.host, () =>
        locations.writeLocated(reference, async ({ host, path }) => {
          const { stdout, stderr } = await ghOutput(host, [...actionArgs(action), '--repo', path]);
          return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        }),
      );
    },
  };
}
