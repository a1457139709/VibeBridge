import { fromPartial } from '@total-typescript/shoehorn';
import type { DesktopAPI } from '#shared/api';
import type {
  DirectAction,
  ForgeResult,
  IssueDetail,
  ListPage,
  ListQuery,
  ListedIssue,
  PullRequestDetail,
  PullRequestSummary,
  RepositoryChoices,
  RepositoryReference,
} from '#packages/forge/domain';
import type { ForgeSidebarEvent } from '#packages/forge-sidebar/protocol';
import type { WorkbenchEvent } from '#shared/snapshot';
import type { Forge, Forges } from '#packages/forge/index';
import { ForgeSidebarData } from '#packages/forge-sidebar/index';
import { testForgeId, testForgeRepository } from './forge';

export interface ForgeAnswers {
  issuePage?(projectId: string, query: ListQuery): Promise<ForgeResult<ListPage<ListedIssue>>>;
  pullRequestPage?(projectId: string, query: ListQuery): Promise<ForgeResult<ListPage<PullRequestSummary>>>;
  issuesByNumber?(projectId: string, numbers: number[]): Promise<ForgeResult<ListedIssue[]>>;
  pullRequestsByNumber?(projectId: string, numbers: number[]): Promise<ForgeResult<PullRequestSummary[]>>;
  repositoryChoices?(projectId: string, directory: string): Promise<ForgeResult<RepositoryChoices>>;
  issueDetail?: ((projectId: string, number: number) => Promise<ForgeResult<IssueDetail>>) | undefined;
  directAction?(projectId: string, action: DirectAction): Promise<ForgeResult<string>>;
  pullRequestDetail?: ((projectId: string, number: number) => Promise<ForgeResult<PullRequestDetail>>) | undefined;
}

const answered = <T>(read: string, answering: Promise<T> | undefined): Promise<T> =>
  answering ?? Promise.reject(new Error(`Unexpected forge read: ${read}`));

export function forgeSidebarData(
  answers: ForgeAnswers,
  emit: (event: ForgeSidebarEvent) => void,
  directoryOf: (projectId: string) => string = projectId => `/work/${projectId}`,
) {
  const projectOf = (repository: RepositoryReference) => repository.id;
  const forge: Partial<Forge> = {
    fetchIssuePage: (repository, query) => answered('issuePage', answers.issuePage?.(projectOf(repository), query)),
    fetchPullRequestPage: (repository, query) =>
      answered('pullRequestPage', answers.pullRequestPage?.(projectOf(repository), query)),
    fetchIssuesByNumber: (repository, numbers) =>
      answered('issuesByNumber', answers.issuesByNumber?.(projectOf(repository), numbers)),
    fetchPullRequestsByNumber: (repository, numbers) =>
      answered('pullRequestsByNumber', answers.pullRequestsByNumber?.(projectOf(repository), numbers)),
    fetchIssueDetail: (repository, number) =>
      answered('issueDetail', answers.issueDetail?.(projectOf(repository), number)),
    fetchPullRequestDetail: (repository, number) =>
      answered('pullRequestDetail', answers.pullRequestDetail?.(projectOf(repository), number)),
  };
  const data = new ForgeSidebarData(
    fromPartial<Forges>({ [testForgeId]: fromPartial<Forge>(forge) }),
    {
      findBoundRepository: projectId => testForgeRepository(`octo/${projectId}`, projectId),
      fetchRepositoryChoices: projectId =>
        answered('repositoryChoices', answers.repositoryChoices?.(projectId, directoryOf(projectId))),
    },
    event => queueMicrotask(() => emit(event)),
  );
  return {
    showForgeList: (projectId, view) => data.showList(projectId, view),
    reportForgeSidebarPresence: presence => data.reportPresence(presence),
    loadMoreForgeList: projectId => data.fetchNextPage(projectId),
    showForgeItems: (projectId, numbers) => data.recordItemsInView(projectId, numbers),
    refreshForgeList: projectId => data.refetchListAndOpenDetail(projectId),
    showRepositoryChoices: projectId => data.showRepositoryChoices(projectId),
    showForgeDetail: (projectId, item) => data.showDetail(projectId, item),
    reportForgeRowResting: (projectId, item) => data.scheduleDetailPrefetch(projectId, item),
    performDirectAction: async (projectId, action) => {
      const result = await answered('directAction', answers.directAction?.(projectId, action));
      if (result.ok) void data.refetchItemChangedBy(projectId, action);
      return result;
    },
  } satisfies Partial<DesktopAPI>;
}

export function workbenchEvents() {
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  return {
    subscribe(listener: (event: WorkbenchEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(event: WorkbenchEvent) {
      for (const listener of listeners) listener(event);
    },
  };
}
