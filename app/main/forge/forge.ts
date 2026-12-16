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
  listedRepository(reference: RepositoryReference): Promise<ForgeResult<RepositoryReference | null>>;
  currentRepository(reference: RepositoryReference): RepositoryReference;
  issueUrl(reference: RepositoryReference, number: number): string;
  issues(reference: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ListedIssue>>>;
  pullRequests(reference: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<PullRequestSummary>>>;
  issuesByNumber(reference: RepositoryReference, numbers: number[]): Promise<ForgeResult<ListedIssue[]>>;
  pullRequestsByNumber(reference: RepositoryReference, numbers: number[]): Promise<ForgeResult<PullRequestSummary[]>>;
  issue(reference: RepositoryReference, number: number): Promise<ForgeResult<IssueDetail>>;
  pullRequest(reference: RepositoryReference, number: number): Promise<ForgeResult<PullRequestDetail>>;
  act(reference: RepositoryReference, action: DirectAction): Promise<ForgeResult<string>>;
}
