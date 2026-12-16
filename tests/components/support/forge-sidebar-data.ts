import { fromPartial } from '@total-typescript/shoehorn';
import type { DesktopAPI } from '../../../app/shared/api';
import type {
  ForgeResult,
  IssueDetail,
  ListPage,
  ListQuery,
  ListedIssue,
  PullRequestDetail,
  PullRequestSummary,
  RepositoryChoices,
  RepositoryReference,
} from '../../../app/shared/forge/forge';
import type { ForgeSidebarEvent } from '../../../app/shared/forge/sidebar-data';
import type { WorkbenchEvent } from '../../../app/shared/model';
import type { Forge } from '../../../app/main/forge/forge';
import type { Forges } from '../../../app/main/forge/forges';
import { ForgeSidebarData } from '../../../app/main/forge/forge-sidebar-data';
import { errorMessage } from '../../../app/shared/caught-error';
import { testForgeId, testForgeRepository } from './forge';

export interface ForgeAnswers {
  issuePage?(projectId: string, query: ListQuery): Promise<ForgeResult<ListPage<ListedIssue>>>;
  pullRequestPage?(projectId: string, query: ListQuery): Promise<ForgeResult<ListPage<PullRequestSummary>>>;
  issuesByNumber?(projectId: string, numbers: number[]): Promise<ForgeResult<ListedIssue[]>>;
  pullRequestsByNumber?(projectId: string, numbers: number[]): Promise<ForgeResult<PullRequestSummary[]>>;
  repositoryChoices?(projectId: string, directory: string): Promise<ForgeResult<RepositoryChoices>>;
  issueDetail?: ((projectId: string, number: number) => Promise<ForgeResult<IssueDetail>>) | undefined;
  pullRequestDetail?: ((projectId: string, number: number) => Promise<ForgeResult<PullRequestDetail>>) | undefined;
}

const folded = <T>(read: string, answering: Promise<ForgeResult<T>> | undefined): Promise<ForgeResult<T>> =>
  (answering ?? Promise.reject(new Error(`Unexpected forge read: ${read}`))).catch(error => ({
    ok: false,
    error: { kind: 'transient', detail: errorMessage(error) },
  }));

export function forgeSidebarData(
  answers: ForgeAnswers,
  emit: (event: ForgeSidebarEvent) => void,
  directoryOf: (projectId: string) => string = projectId => `/work/${projectId}`,
) {
  const projectOf = (repository: RepositoryReference) => repository.id;
  const forge: Partial<Forge> = {
    issues: (repository, query) => folded('issuePage', answers.issuePage?.(projectOf(repository), query)),
    pullRequests: (repository, query) =>
      folded('pullRequestPage', answers.pullRequestPage?.(projectOf(repository), query)),
    issuesByNumber: (repository, numbers) =>
      folded('issuesByNumber', answers.issuesByNumber?.(projectOf(repository), numbers)),
    pullRequestsByNumber: (repository, numbers) =>
      folded('pullRequestsByNumber', answers.pullRequestsByNumber?.(projectOf(repository), numbers)),
    issue: (repository, number) => folded('issueDetail', answers.issueDetail?.(projectOf(repository), number)),
    pullRequest: (repository, number) =>
      folded('pullRequestDetail', answers.pullRequestDetail?.(projectOf(repository), number)),
  };
  const forges = fromPartial<Forges>({ [testForgeId]: forge });
  const data = new ForgeSidebarData(
    forges,
    {
      boundRepository: projectId => testForgeRepository(`octo/${projectId}`, projectId),
      repositoryChoices: projectId =>
        folded('repositoryChoices', answers.repositoryChoices?.(projectId, directoryOf(projectId))),
    },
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
