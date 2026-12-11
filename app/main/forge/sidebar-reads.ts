import type {
  ForgeFailure,
  ForgePresentation,
  IssueDetailResult,
  IssuePage,
  IssuesByNumber,
  ItemsByNumber,
  ListQuery,
  Page,
  PullRequestDetailResult,
  PullRequestPage,
  PullRequestsByNumber,
  RepositoryChoices,
} from '../../shared/forge/forge';
import {
  DetailItemKind,
  ForgeListTab,
  type DetailItem,
  type DetailResult,
  type ForgeListItems,
  type ForgeSidebarEvent,
} from '../../shared/forge/sidebar-data';
import { errorMessage } from '../../shared/caught-error';

export interface ForgeSidebarSources {
  issuePage(projectId: string, query: ListQuery): Promise<IssuePage>;
  pullRequestPage(projectId: string, query: ListQuery): Promise<PullRequestPage>;
  issuesByNumber(projectId: string, numbers: number[]): Promise<IssuesByNumber>;
  pullRequestsByNumber(projectId: string, numbers: number[]): Promise<PullRequestsByNumber>;
  repositoryChoices(projectId: string): Promise<RepositoryChoices>;
  issueDetail(projectId: string, number: number): Promise<IssueDetailResult>;
  pullRequestDetail(projectId: string, number: number): Promise<PullRequestDetailResult>;
  forge(projectId: string): ForgePresentation;
  emit(event: ForgeSidebarEvent): void;
}

interface SourceRead<T> {
  read: () => Promise<T>;
  onFailure: (failure: ForgeFailure) => T;
}

type TabPageQuery<T extends ForgeListTab> = ListQuery & { tab: T };

interface ListedItemNumbers {
  tab: ForgeListTab;
  numbers: number[];
}

async function fromSources<T>(
  sources: ForgeSidebarSources,
  projectId: string,
  { read, onFailure }: SourceRead<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    return onFailure({ kind: 'transient', detail: errorMessage(error), forge: sources.forge(projectId) });
  }
}

export function readPage<T extends ForgeListTab>(
  sources: ForgeSidebarSources,
  projectId: string,
  { tab, ...query }: TabPageQuery<T>,
): Promise<Page<ForgeListItems[T]>> {
  const reads: { [K in ForgeListTab]: () => Promise<Page<ForgeListItems[K]>> } = {
    issues: () => sources.issuePage(projectId, query),
    pullRequests: () => sources.pullRequestPage(projectId, query),
  };
  return fromSources(sources, projectId, {
    read: reads[tab],
    onFailure: failure => ({ ok: false, failure, account: null }),
  });
}

export function readByNumber(
  sources: ForgeSidebarSources,
  projectId: string,
  { tab, numbers }: ListedItemNumbers,
): Promise<ItemsByNumber<ForgeListItems[ForgeListTab]>> {
  const readNumbers = tab === ForgeListTab.issues ? sources.issuesByNumber : sources.pullRequestsByNumber;
  return fromSources<ItemsByNumber<ForgeListItems[ForgeListTab]>>(sources, projectId, {
    read: () => readNumbers(projectId, numbers),
    onFailure: failure => ({ ok: false, failure, account: null }),
  });
}

export function readItem(sources: ForgeSidebarSources, projectId: string, item: DetailItem): Promise<DetailResult> {
  const readDetail = item.kind === DetailItemKind.issue ? sources.issueDetail : sources.pullRequestDetail;
  return fromSources<DetailResult>(sources, projectId, {
    read: () => readDetail(projectId, item.number),
    onFailure: failure => ({ ok: false, failure }),
  });
}

export function readRepositoryChoices(sources: ForgeSidebarSources, projectId: string): Promise<RepositoryChoices> {
  return fromSources<RepositoryChoices>(sources, projectId, {
    read: () => sources.repositoryChoices(projectId),
    onFailure: failure => ({ ok: false, failure }),
  });
}
