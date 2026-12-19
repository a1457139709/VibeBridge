import assert from 'node:assert/strict';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import {
  type ForgeCapabilities,
  type IssueDetail,
  type ForgeResult,
  type IssueReference,
  type ListedIssue,
  type RelatedIssue,
  type SubIssue,
  ListState,
} from '../../../forge/contract';
import type { SidebarProject } from '../../contract';
import {
  deferred,
  provideWorkbench,
  buildHostSettings,
  renderForgeSidebar,
  type HostSettings,
  type HostSnapshot,
  type HostEvent,
} from './host';
import { forgeSidebarData } from './forge-answers';
import { testForgeCapabilities, testForge, testForgeUrl, testForgeView, testForgeRepository } from './forge';
import { t } from './localization';
import { issue as listedIssue } from './forge-lists';
import { forgeSidebar } from './sidebar-queries';
import { PanelType } from '../../../panel-types/contract';
import { RunState } from '../../../terminal/contract';

export const repositoryUrl = `${testForgeUrl}/ada/alpha`;
export const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
export const summary = (number: number, extra: Partial<ListedIssue> = {}): ListedIssue =>
  listedIssue(number, { createdAt: hoursAgo(3), ...extra });
export const reference = (number: number, extra: Partial<IssueReference> = {}): IssueReference => ({
  number,
  title: `Issue ${number}`,
  state: ListState.open,
  closedAs: null,
  url: `${repositoryUrl}/issues/${number}`,
  ...extra,
});
export const related = (number: number, extra: Partial<RelatedIssue> = {}): RelatedIssue => ({
  ...reference(number),
  path: null,
  ...extra,
});
export const subIssue = (number: number, extra: Partial<SubIssue> = {}): SubIssue => ({
  ...reference(number),
  path: null,
  prerequisites: [],
  unlistedOpenPrerequisites: 0,
  ...extra,
});
export const detail = (number: number, extra: Partial<IssueDetail> = {}): IssueDetail => ({
  ...summary(number),
  url: `${repositoryUrl}/issues/${number}`,
  author: 'lin',
  assignees: [],
  body: '',
  comments: [],
  commentCount: 0,
  parent: null,
  subIssues: [],
  subIssueProgress: { closed: 0, total: 0 },
  prerequisites: [],
  prerequisiteTotal: extra.prerequisites?.length ?? 0,
  followUps: [],
  followUpTotal: extra.followUps?.length ?? 0,
  closingPullRequests: [],
  links: { issuePrefix: `${repositoryUrl}/issues/`, pullRequestPrefix: `${repositoryUrl}/pull/` },
  canWrite: true,
  ...extra,
});

interface Request {
  number: number;
  answer(result: ForgeResult<IssueDetail>): void;
}

export function renderWorkbench(
  issues: ListedIssue[],
  capabilities: ForgeCapabilities = testForgeCapabilities,
  settings: Partial<HostSettings> = {},
) {
  const project: SidebarProject & { name: string } = {
    id: 'alpha',
    name: 'Alpha',
    directory: '/work/alpha',
    ephemeralPanels: [],
    repository: testForgeRepository('ada/alpha'),
    ...testForgeView,
    capabilities,
    residentPanels: [
      {
        id: 'panel',
        type: PanelType.codex,
        run: { id: 'run', panelId: 'panel', projectId: 'alpha', state: RunState.running, title: 'Alpha session' },
      },
    ],
  };
  const snapshot: HostSnapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: true, width: 380 },
    activeProjectId: 'alpha',
    settings: { ...buildHostSettings(), ...settings },
    projects: [project],
  };
  const listeners = new Set<(event: HostEvent) => void>();
  const requests: Request[] = [];
  provideWorkbench({
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    saveSidebar: async () => {},
    ...forgeSidebarData(
      {
        issuePage: async () => ({
          ok: true,
          value: { items: issues, nextCursor: null, labels: [], counts: { open: issues.length, closed: 0 } },
        }),
        issueDetail: (projectId, number) => {
          assert.equal(projectId, 'alpha');
          const answer = deferred<ForgeResult<IssueDetail>>();
          requests.push({ number, answer: answer.resolve });
          return answer.promise;
        },
      },
      event => {
        for (const listener of listeners) listener(event);
      },
    ),
  });
  renderForgeSidebar(snapshot);
  const request = (count: number) =>
    waitFor(() => {
      assert.equal(requests.length, count, 'detail requests made');
      return requests[count - 1];
    });
  return { user: userEvent.setup(), request };
}

export const pane = () => within(forgeSidebar()).getByRole('region', { name: t('issueDetail') });
export const row = (title: string) => waitFor(() => within(forgeSidebar()).getByRole('button', { name: title }));
