import { ListState, type PullRequestSummary } from '../../../forge/contract';

export const pullRequest = (number: number, extra: Partial<PullRequestSummary> = {}): PullRequestSummary => ({
  number,
  title: `Change ${number}`,
  state: ListState.open,
  createdAt: new Date(Date.now() - 2 * 86400e3).toISOString(),
  author: 'lin',
  checks: 'none',
  labels: [],
  ...extra,
});
