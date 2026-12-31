import type { ForgeId } from './forge-id';
import type { ForgeDescription } from './forge-description';
import type { ForgeResult } from './forge-result';
import type { RepositoryChoices, RepositoryReference } from './repository';
import type { ListPage, ListQuery } from './item-list';
import type { ListedIssue } from './issue';
import type { IssueDetail } from './issue-detail';
import type { PullRequestSummary } from './pull-request';
import type { PullRequestDetail } from './pull-request-detail';
import type { DirectAction } from './direct-action';

export interface Forge {
  readonly id: ForgeId;
  readonly defaultHost: string;
  readonly description: ForgeDescription;
  fetchRepositoryChoices(host: string, originUrl: string | null): Promise<ForgeResult<RepositoryChoices>>;
  fetchListedRepository(repository: RepositoryReference): Promise<ForgeResult<RepositoryReference | null>>;
  chooseCurrentRepository(repository: RepositoryReference): RepositoryReference;
  buildIssueUrl(repository: RepositoryReference, number: number): string;
  fetchIssuePage(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ListedIssue>>>;
  fetchPullRequestPage(
    repository: RepositoryReference,
    query: ListQuery,
  ): Promise<ForgeResult<ListPage<PullRequestSummary>>>;
  fetchIssuesByNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<ListedIssue[]>>;
  fetchPullRequestsByNumber(
    repository: RepositoryReference,
    numbers: number[],
  ): Promise<ForgeResult<PullRequestSummary[]>>;
  fetchIssueDetail(repository: RepositoryReference, number: number): Promise<ForgeResult<IssueDetail>>;
  fetchPullRequestDetail(repository: RepositoryReference, number: number): Promise<ForgeResult<PullRequestDetail>>;
  performDirectAction(repository: RepositoryReference, action: DirectAction): Promise<ForgeResult<string>>;
}
