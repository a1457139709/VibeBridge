import assert from 'node:assert/strict';
import { waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import {
  type ForgeCapabilities,
  type ForgeError,
  type ForgeResult,
  type ListPage,
  type ListQuery,
  type IssueSummary,
  type ListedIssue,
  type PullRequestSummary,
  ListState,
} from '../../../forge/contract';
import { type SidebarProject, ForgeListTab } from '../../contract';
import {
  deferred,
  provideWorkbench,
  buildHostSettings,
  renderForgeSidebar,
  type HostSnapshot,
  type HostEvent,
  type HostClient,
} from './host';
import { testForgeCapabilities, testForgeUrl, testForgeView, testForgeRepository } from './forge';
import { stubLayoutApis } from './no-layout';
import { forgeSidebarData, type ForgeAnswers } from './forge-answers';
import { selectElement } from './elements';
import { t } from './localization';
import { forgeSidebar } from './sidebar-queries';
import { PanelType } from '../../../panel-types/contract';
import { RunState } from '../../../terminal/contract';

const project = (id: string, name: string, capabilities: ForgeCapabilities): SidebarProject & { name: string } => ({
  id,
  name,
  directory: `/work/${id}`,
  ephemeralPanels: [],
  repository: testForgeRepository(`ada/${id}`),
  ...testForgeView,
  capabilities,
  residentPanels: [
    {
      id: `${id}-panel`,
      type: PanelType.codex,
      run: {
        id: `${id}-run`,
        panelId: `${id}-panel`,
        projectId: id,
        state: RunState.running,
        title: `${name} session`,
      },
    },
  ],
});
export const bug = { name: 'bug', color: 'd73a4a' },
  docs = { name: 'docs', color: '0075ca' };
export const summary = (number: number, extra: Partial<IssueSummary> = {}): IssueSummary => ({
  number,
  title: `Issue ${number}`,
  state: ListState.open,
  closedAs: null,
  createdAt: new Date(Date.now() - 3 * 3600e3).toISOString(),
  labels: [],
  openPrerequisites: [],
  unlistedOpenPrerequisites: 0,
  ...extra,
});
export const issue = (number: number, extra: Partial<ListedIssue> = {}): ListedIssue => ({
  ...summary(number),
  url: `${testForgeUrl}/ada/alpha/issues/${number}`,
  parent: null,
  subIssues: { closed: 0, total: 0, issues: [], unlisted: 0 },
  ...extra,
});
export const page = <Item = ListedIssue,>(
  items: Item[],
  cursor: string | null = null,
): ForgeResult<ListPage<Item>> => ({
  ok: true,
  value: { items, nextCursor: cursor, labels: [bug, docs], counts: { open: 7, closed: 2 } },
});
export const failed = (error: ForgeError): ForgeResult<never> => ({ ok: false, error });

export const listGeometry: { viewport: number; row: number; rowHeightOf: ((issue: number) => number) | null } = {
  viewport: 10_000,
  row: 40,
  rowHeightOf: null,
};
const scrollTops = new WeakMap<Element, number>();
function stubListGeometry() {
  const { prototype } = window.HTMLElement;
  Object.defineProperties(prototype, {
    clientHeight: {
      configurable: true,
      get(this: HTMLElement) {
        return this.matches('.forge-scroll') ? listGeometry.viewport : 0;
      },
    },
    offsetHeight: {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.matches('.forge-rows > li')) return 0;
        const issue = this.querySelector('[data-issue]')?.getAttribute('data-issue');
        return issue && listGeometry.rowHeightOf ? listGeometry.rowHeightOf(Number(issue)) : listGeometry.row;
      },
    },
    scrollTop: {
      configurable: true,
      get(this: HTMLElement) {
        return scrollTops.get(this) ?? 0;
      },
      set(this: HTMLElement, value: number) {
        scrollTops.set(this, value);
      },
    },
  });
}

export function stubSidebarApis() {
  stubLayoutApis();
  stubListGeometry();
  for (const target of [globalThis, window]) Object.assign(target, { KeyframeEffect: class {} });
  window.HTMLElement.prototype.checkVisibility = () => true;
}

interface Request {
  list: 'issues' | 'pullRequests';
  projectId: string;
  query: ListQuery;
  answer(page: ForgeResult<ListPage<ListedIssue>> | ForgeResult<ListPage<PullRequestSummary>>): void;
}

export function renderWorkbench(capabilities = testForgeCapabilities, api: Partial<HostClient> & ForgeAnswers = {}) {
  const snapshot: HostSnapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: true, width: 380 },
    activeProjectId: 'alpha',
    settings: buildHostSettings(),
    projects: [project('alpha', 'Alpha', capabilities), project('beta', 'Beta', capabilities)],
  };
  const listeners = new Set<(event: HostEvent) => void>();
  const publish = () => {
    for (const listener of listeners) listener({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
  };
  const requests: Request[] = [];
  const listRequest = <Answer extends ForgeResult<ListPage<ListedIssue>> | ForgeResult<ListPage<PullRequestSummary>>>(
    list: Request['list'],
    projectId: string,
    query: ListQuery,
  ) => {
    const answer = deferred<Answer>();
    requests.push({ list, projectId, query: structuredClone(query), answer: answer.resolve });
    return answer.promise;
  };
  const {
    issuePage,
    pullRequestPage,
    fetchRepositoryChoices: repositoryChoices,
    issueDetail,
    pullRequestDetail,
    ...calls
  } = api;
  const forge: ForgeAnswers = {
    repositoryChoices:
      repositoryChoices ??
      (async () => ({
        ok: true,
        value: { account: 'ada', origin: null, repositories: [testForgeRepository('ada/alpha')] },
      })),
    issuePage:
      issuePage ??
      ((projectId, query) => listRequest<ForgeResult<ListPage<ListedIssue>>>(ForgeListTab.issues, projectId, query)),
    pullRequestPage:
      pullRequestPage ??
      ((projectId, query) =>
        listRequest<ForgeResult<ListPage<PullRequestSummary>>>(ForgeListTab.pullRequests, projectId, query)),
    issuesByNumber: async () => ({ ok: true, value: [] }),
    pullRequestsByNumber: async () => ({ ok: true, value: [] }),
    issueDetail,
    pullRequestDetail,
  };
  const sidebarCalls = forgeSidebarData(forge, event => {
    for (const listener of listeners) listener(event);
  });
  const shownRows: number[][] = [];
  provideWorkbench({
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    saveSidebar: async (sidebar, preferences) => {
      snapshot[sidebar] = preferences;
      publish();
    },
    ...sidebarCalls,
    showForgeItems: (projectId, numbers) => {
      shownRows.push(numbers);
      return sidebarCalls.showForgeItems(projectId, numbers);
    },
    ...calls,
  });
  renderForgeSidebar(snapshot);
  const request = (count: number) =>
    waitFor(() => {
      assert.equal(requests.length, count, 'requests made');
      return requests[count - 1];
    });
  return { user: userEvent.setup(), requests, request, snapshot, publish, forge, shownRows };
}

export const refresh = () => within(forgeSidebar()).getByRole('button', { name: t('refresh') });
export const stateFilter = (state: 'open' | 'closed', count: number) =>
  within(forgeSidebar()).getByRole('button', {
    name: name =>
      name.startsWith(t(state === ListState.open ? 'filterOpen' : 'filterClosed')) && name.endsWith(String(count)),
  });
export const labelsFilter = () =>
  within(forgeSidebar()).getByRole('button', { name: name => name.startsWith(t('labelsFilter')) });
export const rows = () =>
  within(forgeSidebar())
    .queryAllByRole('listitem')
    .map(row => selectElement('.forge-row-title', row).textContent);
export const openNoFilter = { search: '', state: 'open', labels: [] };
