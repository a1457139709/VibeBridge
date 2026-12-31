import type { ForgeResult, ListPage, ListQuery, RepositoryReference } from '#packages/forge/domain';
import type { Forges } from '#packages/forge/index';
import type { ForgeListItems, ForgeListTab } from './forge-lists';
import type { DetailResult } from './detail';

interface TabFetches<T extends ForgeListTab> {
  fetchPage(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ForgeListItems[T]>>>;
  fetchByNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<ForgeListItems[T][]>>;
  fetchDetail(repository: RepositoryReference, number: number): Promise<DetailResult>;
}
export type FetchesByTab = { [K in ForgeListTab]: TabFetches<K> };
export function createFetchesByTab(forges: Forges): FetchesByTab {
  const chooseForge = (repository: RepositoryReference) => forges[repository.forgeId];
  return {
    issues: {
      fetchPage: (repository, query) => chooseForge(repository).fetchIssuePage(repository, query),
      fetchByNumber: (repository, numbers) => chooseForge(repository).fetchIssuesByNumber(repository, numbers),
      fetchDetail: (repository, number) => chooseForge(repository).fetchIssueDetail(repository, number),
    },
    pullRequests: {
      fetchPage: (repository, query) => chooseForge(repository).fetchPullRequestPage(repository, query),
      fetchByNumber: (repository, numbers) => chooseForge(repository).fetchPullRequestsByNumber(repository, numbers),
      fetchDetail: (repository, number) => chooseForge(repository).fetchPullRequestDetail(repository, number),
    },
  };
}
export function narrowToTabFetches<T extends ForgeListTab>(fetches: FetchesByTab, tab: T): TabFetches<T> {
  const tabs: { [K in ForgeListTab]: TabFetches<K> } = fetches;
  return tabs[tab];
}
