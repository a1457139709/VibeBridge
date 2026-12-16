import type {
  DirectAction,
  ForgeDescription,
  ForgeId,
  IssueDetail,
  ListPage,
  ListQuery,
  ListedIssue,
  PullRequestDetail,
  PullRequestSummary,
  RepositoryChoices,
  RepositoryReference,
} from '../../shared/forge/forge';

export type BindableRepositories = Omit<Extract<RepositoryChoices, { ok: true }>, 'ok' | 'forge'>;

export interface Forge {
  readonly id: ForgeId;
  readonly defaultHost: string;
  readonly description: ForgeDescription;
  repositoryChoices(host: string, originUrl: string | null): Promise<BindableRepositories>;
  listedRepository(repository: RepositoryReference): Promise<RepositoryReference | null>;
  currentRepository(repository: RepositoryReference): RepositoryReference;
  issueUrl(repository: RepositoryReference, number: number): string;
  issues(repository: RepositoryReference, query: ListQuery): Promise<ListPage<ListedIssue>>;
  pullRequests(repository: RepositoryReference, query: ListQuery): Promise<ListPage<PullRequestSummary>>;
  issuesByNumber(repository: RepositoryReference, numbers: number[]): Promise<ListedIssue[]>;
  pullRequestsByNumber(repository: RepositoryReference, numbers: number[]): Promise<PullRequestSummary[]>;
  issue(repository: RepositoryReference, number: number): Promise<IssueDetail>;
  pullRequest(repository: RepositoryReference, number: number): Promise<PullRequestDetail>;
  act(repository: RepositoryReference, action: DirectAction): Promise<string>;
}
