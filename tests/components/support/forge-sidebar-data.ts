import type { DesktopAPI } from '../../../app/shared/api';
import type {
  ForgeFailure,
  IssueDetailResult,
  IssuePage,
  IssuesByNumber,
  ListQuery,
  PullRequestDetailResult,
  PullRequestPage,
  PullRequestsByNumber,
  RepositoryChoices,
  RepositoryReference,
} from '../../../app/shared/forge/forge';
import type { ForgeSidebarEvent } from '../../../app/shared/forge/sidebar-data';
import type { WorkbenchEvent } from '../../../app/shared/model';
import { ForgeSidebarData } from '../../../app/main/forge/forge-sidebar-data';
import { errorMessage } from '../../../app/shared/caught-error';
import { testForge, testForgeRepository } from './forge';

export interface ForgeAnswers {
  issuePage?(projectId: string, query: ListQuery): Promise<IssuePage>;
  pullRequestPage?(projectId: string, query: ListQuery): Promise<PullRequestPage>;
  issuesByNumber?(projectId: string, numbers: number[]): Promise<IssuesByNumber>;
  pullRequestsByNumber?(projectId: string, numbers: number[]): Promise<PullRequestsByNumber>;
  repositoryChoices?(projectId: string, directory: string): Promise<RepositoryChoices>;
  issueDetail?: ((projectId: string, number: number) => Promise<IssueDetailResult>) | undefined;
  pullRequestDetail?: ((projectId: string, number: number) => Promise<PullRequestDetailResult>) | undefined;
}

type Failed = { ok: false; failure: ForgeFailure };

const settledLikeForgeAccess = (error: unknown): Failed => ({
  ok: false,
  failure: { kind: 'transient', detail: errorMessage(error), forge: testForge },
});
const settled = <T>(read: string, answering: Promise<T> | undefined): Promise<T | Failed> =>
  (answering ?? Promise.reject(new Error(`Unexpected forge read: ${read}`))).catch(settledLikeForgeAccess);
const settledWithAccount = <T>(
  read: string,
  answering: Promise<T> | undefined,
): Promise<T | (Failed & { account: null })> =>
  (answering ?? Promise.reject(new Error(`Unexpected forge read: ${read}`))).catch(error => ({
    ...settledLikeForgeAccess(error),
    account: null,
  }));

export function forgeSidebarData(
  answers: ForgeAnswers,
  emit: (event: ForgeSidebarEvent) => void,
  directoryOf: (projectId: string) => string = projectId => `/work/${projectId}`,
) {
  const projectOf = (repository: RepositoryReference | null) => repository?.id ?? '';
  const data = new ForgeSidebarData(
    {
      issuePage: (repository, query) =>
        settledWithAccount('issuePage', answers.issuePage?.(projectOf(repository), query)),
      pullRequestPage: (repository, query) =>
        settledWithAccount('pullRequestPage', answers.pullRequestPage?.(projectOf(repository), query)),
      issuesByNumber: (repository, numbers) =>
        settledWithAccount('issuesByNumber', answers.issuesByNumber?.(projectOf(repository), numbers)),
      pullRequestsByNumber: (repository, numbers) =>
        settledWithAccount('pullRequestsByNumber', answers.pullRequestsByNumber?.(projectOf(repository), numbers)),
      repositoryChoices: (repository, directory) =>
        settled('repositoryChoices', answers.repositoryChoices?.(projectOf(repository), directory)),
      issueDetail: (repository, number) => settled('issueDetail', answers.issueDetail?.(projectOf(repository), number)),
      pullRequestDetail: (repository, number) =>
        settled('pullRequestDetail', answers.pullRequestDetail?.(projectOf(repository), number)),
    },
    { repository: projectId => testForgeRepository(`octo/${projectId}`, projectId), directory: directoryOf },
    event => queueMicrotask(() => emit(event)),
  );
  return {
    showForgeList: (projectId, view) => data.showList(projectId, view),
    reportForgeSidebarPresence: presence => data.reportPresence(presence),
    loadMoreForgeList: projectId => data.loadMore(projectId),
    showForgeItems: (projectId, numbers) => data.showItems(projectId, numbers),
    refreshForgeList: projectId => data.refresh(projectId),
    showRepositoryChoices: projectId => data.showRepositoryChoices(projectId),
    showForgeDetail: (projectId, item) => data.showDetail(projectId, item),
    reportForgeRowResting: (projectId, item) => data.reportRestingOn(projectId, item),
    reportForgeItemChanged: (projectId, item) => data.reloadChanged(projectId, item),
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
