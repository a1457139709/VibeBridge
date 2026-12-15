import { fromPartial } from '@total-typescript/shoehorn';
import { ForgeSidebarData, type SidebarForgeAccess } from '../../app/main/forge/forge-sidebar-data';
import type {
  IssueDetail,
  IssueDetailResult,
  IssuePage,
  IssuesByNumber,
  ListQuery,
  ListedIssue,
  RepositoryReference,
} from '../../app/shared/forge/forge';
import type { DetailItem, ForgeLists, ForgeSidebarEvent, ShownDetail } from '../../app/shared/forge/sidebar-data';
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
  blockedBy: [],
  unlistedBlockers: 0,
  parent: null,
  subIssues: { closed: 0, total: 0, issues: [], unlisted: 0 },
});
export const detail = (
  number: number,
  title = `Issue ${number}`,
  extra: Partial<IssueDetail> = {},
): IssueDetailResult => ({
  ok: true,
  issue: fromPartial<IssueDetail>({
    number,
    title,
    state: 'open',
    closedAs: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    labels: [],
    parent: null,
    subIssues: [],
    blockedBy: [],
    ...extra,
  }),
});
export const page = (numbers: number[], cursor: string | null = null): Extract<IssuePage, { ok: true }> => ({
  ok: true,
  items: numbers.map(issue),
  nextCursor: cursor,
  labels: [],
  counts: { open: numbers.length, closed: 0 },
});
export const byNumber = (items: ListedIssue[]): IssuesByNumber => ({ ok: true, items });
export const answersTakenIn = () => new Promise<void>(resolve => setImmediate(resolve));

export const boundTo = (projectId: string): RepositoryReference => ({
  forge: 'github',
  host: 'github.com',
  id: `R_${projectId}`,
  path: `octo/${projectId}`,
});

type ReadAnswer = Awaited<ReturnType<SidebarForgeAccess[keyof SidebarForgeAccess]>>;

interface ForgeRead {
  query?: ListQuery | undefined;
  item?: DetailItem | undefined;
  byNumber?: { kind: DetailItem['kind']; numbers: number[] } | undefined;
  directory?: string | undefined;
}

export function sidebarData({ unbound = [], deleted = [] }: { unbound?: string[]; deleted?: string[] } = {}) {
  const projectOf = (repository: RepositoryReference | null) => repository?.id.replace(/^R_/, '') ?? null;
  const reads: (ForgeRead & {
    projectId: string | null;
    repository: RepositoryReference | null;
    answer(value: ReadAnswer): void;
  })[] = [];
  const waiting: (() => void)[] = [];
  const read = <Answer extends ReadAnswer>(repository: RepositoryReference | null, asked: ForgeRead = {}) =>
    new Promise<Answer>(answer => {
      reads.push({ ...asked, projectId: projectOf(repository), repository, answer: (value: Answer) => answer(value) });
      for (const wake of waiting.splice(0)) wake();
    });
  const readNumber = async (count: number) => {
    while (reads.length < count) await new Promise<void>(wake => waiting.push(wake));
    return reads[count - 1];
  };
  const events: ForgeSidebarEvent[] = [];
  const access: SidebarForgeAccess = {
    issuePage: (repository, query) => read(repository, { query }),
    pullRequestPage: (repository, query) => read(repository, { query }),
    issuesByNumber: (repository, numbers) => read(repository, { byNumber: { kind: 'issue', numbers } }),
    pullRequestsByNumber: (repository, numbers) => read(repository, { byNumber: { kind: 'pullRequest', numbers } }),
    repositoryChoices: (repository, directory) => read(repository, { directory }),
    issueDetail: (repository, number) => read(repository, { item: { kind: 'issue', number } }),
    pullRequestDetail: (repository, number) => read(repository, { item: { kind: 'pullRequest', number } }),
  };
  const data = new ForgeSidebarData(
    access,
    {
      boundRepository: projectId => (unbound.includes(projectId) ? null : boundTo(projectId)),
      directory: projectId => {
        if (deleted.includes(projectId)) throw new Error(`Project ${projectId} was deleted.`);
        return `/work/${projectId}`;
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
  shown?.result.ok && 'issue' in shown.result ? shown.result.issue.title : undefined;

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
