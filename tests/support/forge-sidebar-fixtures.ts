import { fromPartial } from '@total-typescript/shoehorn';
import { ForgeSidebarData } from '../../app/main/forge/forge-sidebar-data';
import type { Forge } from '../../app/packages/forge/main';
import type {
  ForgeResult,
  IssueDetail,
  ListPage,
  ListQuery,
  ListedIssue,
  RepositoryReference,
} from '../../app/packages/forge/contract';
import type { ForgeLists, ForgeSidebarEvent, ShownDetail } from '../../app/shared/forge/sidebar-data';
import type { DetailItem } from '../../app/packages/forge/contract';
import { openNoFilter } from './bound-workbench';
import { lastOf } from './expected';

export const forge = { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' };
export const issue = (number: number): ListedIssue => ({
  number,
  title: `Issue ${number}`,
  state: 'open',
  closedAs: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  url: `https://github.com/octo/tools/issues/${number}`,
  labels: [],
  openPrerequisites: [],
  unlistedOpenPrerequisites: 0,
  parent: null,
  subIssues: { closed: 0, total: 0, issues: [], unlisted: 0 },
});
export const detail = (
  number: number,
  title = `Issue ${number}`,
  extra: Partial<IssueDetail> = {},
): ForgeResult<IssueDetail> => ({
  ok: true,
  value: fromPartial<IssueDetail>({
    number,
    title,
    state: 'open',
    closedAs: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    labels: [],
    parent: null,
    subIssues: [],
    prerequisites: [],
    ...extra,
  }),
});
export const page = (numbers: number[], cursor: string | null = null) =>
  ({
    ok: true,
    value: { items: numbers.map(issue), nextCursor: cursor, labels: [], counts: { open: numbers.length, closed: 0 } },
  }) satisfies ForgeResult<ListPage<ListedIssue>>;
export const byNumber = (items: ListedIssue[]): ForgeResult<ListedIssue[]> => ({ ok: true, value: items });
export const answersTakenIn = () => new Promise<void>(resolve => setImmediate(resolve));

export const boundTo = (projectId: string): RepositoryReference => ({
  forge: 'github',
  host: 'github.com',
  id: `R_${projectId}`,
  path: `octo/${projectId}`,
});

type ForgeRead =
  | 'fetchIssuePage'
  | 'fetchPullRequestPage'
  | 'fetchIssuesByNumber'
  | 'fetchPullRequestsByNumber'
  | 'fetchIssueDetail'
  | 'fetchPullRequestDetail';
type ReadAnswer = Awaited<ReturnType<Forge[ForgeRead | 'fetchRepositoryChoices']>>;

interface ReadAsked {
  query?: ListQuery | undefined;
  item?: DetailItem | undefined;
  byNumber?: { kind: DetailItem['kind']; numbers: number[] } | undefined;
}

export function sidebarData({ unbound = [], deleted = [] }: { unbound?: string[]; deleted?: string[] } = {}) {
  const projectOf = (repository: RepositoryReference | null) => repository?.id.replace(/^R_/, '') ?? null;
  const reads: (ReadAsked & {
    projectId: string | null;
    repository: RepositoryReference | null;
    answer(value: ReadAnswer): void;
  })[] = [];
  const waiting: (() => void)[] = [];
  const read = <Answer extends ReadAnswer>(repository: RepositoryReference | null, asked: ReadAsked = {}) =>
    new Promise<Answer>(answer => {
      reads.push({ ...asked, projectId: projectOf(repository), repository, answer: (value: Answer) => answer(value) });
      for (const wake of waiting.splice(0)) wake();
    });
  const readNumber = async (count: number) => {
    while (reads.length < count) await new Promise<void>(wake => waiting.push(wake));
    return reads[count - 1];
  };
  const events: ForgeSidebarEvent[] = [];
  const forge: Pick<Forge, ForgeRead> = {
    fetchIssuePage: (repository, query) => read(repository, { query }),
    fetchPullRequestPage: (repository, query) => read(repository, { query }),
    fetchIssuesByNumber: (repository, numbers) => read(repository, { byNumber: { kind: 'issue', numbers } }),
    fetchPullRequestsByNumber: (repository, numbers) =>
      read(repository, { byNumber: { kind: 'pullRequest', numbers } }),
    fetchIssueDetail: (repository, number) => read(repository, { item: { kind: 'issue', number } }),
    fetchPullRequestDetail: (repository, number) => read(repository, { item: { kind: 'pullRequest', number } }),
  };
  const data = new ForgeSidebarData(
    { github: fromPartial<Forge>(forge) },
    {
      boundRepository: projectId => (unbound.includes(projectId) ? null : boundTo(projectId)),
      repositoryChoices: projectId => {
        if (deleted.includes(projectId)) throw new Error(`Project ${projectId} was deleted.`);
        return read(boundTo(projectId));
      },
    },
    event => events.push(event),
  );
  const lists = (projectId = 'alpha') =>
    events.findLast(
      (event): event is Extract<ForgeSidebarEvent, { kind: 'forgeLists' }> =>
        event.kind === 'forgeLists' && event.projectId === projectId,
    )?.lists;
  const choices = (projectId = 'alpha') =>
    events.findLast(
      (event): event is Extract<ForgeSidebarEvent, { kind: 'repositoryChoices' }> =>
        event.kind === 'repositoryChoices' && event.projectId === projectId,
    )?.choices;
  const shownDetail = (projectId = 'alpha') =>
    events.findLast(
      (event): event is Extract<ForgeSidebarEvent, { kind: 'forgeDetail' }> =>
        event.kind === 'forgeDetail' && event.projectId === projectId,
    )?.detail;
  return { data, reads, readNumber, events, lists, choices, shownDetail };
}
export const numbers = (lists: ForgeLists | undefined) => lists?.issues.loaded?.items.map(item => item.number);
export const detailTitle = (shown: ShownDetail | undefined) =>
  shown?.result.ok ? shown.result.value.title : undefined;

export async function shownIssues(
  { data, reads }: ReturnType<typeof sidebarData>,
  numbers: number[],
  projectId = 'alpha',
) {
  void data.reportPresence({ visible: true, foreground: true, projectId });
  const shown = data.showList(projectId, { tab: 'issues', filter: openNoFilter });
  lastOf(reads).answer(page(numbers));
  await shown;
}
