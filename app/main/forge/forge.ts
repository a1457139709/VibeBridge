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
} from '../../shared/forge/forge';

export interface Forge {
  readonly id: ForgeId;
  readonly defaultHost: string;
  readonly description: ForgeDescription;
  repositoryChoices(host: string, originUrl: string | null): Promise<ForgeResult<RepositoryChoices>>;
  listedRepository(repository: RepositoryReference): Promise<ForgeResult<RepositoryReference | null>>;
  currentRepository(repository: RepositoryReference): RepositoryReference;
  issueUrl(repository: RepositoryReference, number: number): string;
  issues(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ListedIssue>>>;
  pullRequests(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<PullRequestSummary>>>;
  issuesByNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<ListedIssue[]>>;
  pullRequestsByNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<PullRequestSummary[]>>;
  issue(repository: RepositoryReference, number: number): Promise<ForgeResult<IssueDetail>>;
  pullRequest(repository: RepositoryReference, number: number): Promise<ForgeResult<PullRequestDetail>>;
  act(repository: RepositoryReference, action: DirectAction): Promise<ForgeResult<string>>;
}
