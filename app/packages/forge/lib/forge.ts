import type {
  DirectAction,
  ForgeDescription,
  ForgeId,
  ForgeResult,
  IssueDetail,
  ListPage,
  ListQuery,
  ListedIssue,
  PullRequestDetail,
  PullRequestSummary,
  RepositoryChoices,
  RepositoryReference,
} from '../../../shared/forge/forge';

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
