import assert from 'node:assert/strict';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../../app/renderer/Workbench';
import { buildDefaultSettings } from '#packages/settings/domain';
import type { ProjectView } from '#shared/project';
import type { Snapshot } from '#shared/snapshot';
import type { DirectAction, ForgeResult, IssueDetail, PullRequestDetail } from '#packages/forge/domain';
import { deferred, provideWorkbench } from './workbench';
import { forgeSidebarData, workbenchEvents } from './forge-sidebar-data';
import { testForge, testForgeUrl, testForgeView, testForgeRepository } from './forge';
import { issue as listedIssue } from './forge-lists';
import { pullRequest as listedPullRequest } from '../../support/pull-requests';
import { requireValue } from '../../../app/renderer/common/required';
import { t } from './localization';
import { detailHeading, forgeSidebar } from './sidebar-queries';

export const repositoryUrl = `${testForgeUrl}/ada/alpha`;
export const titles = { issue: 'Spec', pullRequest: 'Read-only detail' };
const links = { issuePrefix: `${repositoryUrl}/issues/`, pullRequestPrefix: `${repositoryUrl}/pull/` };
export const issueDetail = (number: number, extra: Partial<IssueDetail> = {}): IssueDetail => {
  const {
    openPrerequisites: _,
    unlistedOpenPrerequisiteCount: __,
    parentNumber: ___,
    subIssues: ____,
    ...summary
  } = listedIssue(number, { title: titles.issue });
  return {
    ...summary,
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
    prerequisiteCount: 0,
    followUps: [],
    followUpCount: 0,
    closingPullRequests: [],
    links,
    canWrite: true,
    ...extra,
  };
};
export const pullDetail = (number: number, extra: Partial<PullRequestDetail> = {}): PullRequestDetail => {
  const { checks: _, ...summary } = listedPullRequest(number, { title: titles.pullRequest });
  return {
    ...summary,
    url: `${repositoryUrl}/pull/${number}`,
    changesUrl: `${repositoryUrl}/pull/${number}/files`,
    head: 'feature',
    base: 'main',
    body: '',
    timeline: [],
    earlierEntryCount: 0,
    closingIssues: [],
    links,
    reviewDecision: null,
    checks: { state: null, counts: [], total: 0, url: `${repositoryUrl}/pull/${number}/checks`, listedChecks: [] },
    mergeState: 'clean',
    mergeOptions: { methods: ['merge', 'squash', 'rebase'], defaultMethod: 'merge', queueEnabled: false },
    canWrite: true,
    ...extra,
  };
};

export interface Forge {
  issue?: IssueDetail;
  pullRequest?: PullRequestDetail;
}
interface ActionRequest {
  action: DirectAction;
  answer(result: ForgeResult<string>): void;
  fail(error: Error): void;
}

function renderWorkbench(forge: Forge) {
  const project: ProjectView = {
    id: 'alpha',
    name: 'Alpha',
    directory: '/work/alpha',
    layout: { panel: 'panel' },
    ephemeralPanels: [],
    repository: testForgeRepository('ada/alpha'),
    ...testForgeView,
    residentPanels: [
      {
        id: 'panel',
        type: 'codex',
        run: { id: 'run', state: 'running', title: 'Alpha session' },
      },
    ],
  };
  const snapshot: Snapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: true, width: 380 },
    activeProjectId: 'alpha',
    settings: buildDefaultSettings(),
    settingsConflicts: [],
    errors: [],
    projects: [project],
  };
  const actions: ActionRequest[] = [];
  const reads = { issue: 0, pullRequest: 0, pages: 0, rows: 0 };
  const events = workbenchEvents();
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    reportRendererReady: async () => {},
    subscribe: events.subscribe,
    saveSidebar: async () => {},
    activateProject: async () => {},
    saveLayout: async () => {},
    ...forgeSidebarData(
      {
        issuePage: async () => {
          reads.pages++;
          return {
            ok: true,
            value: {
              items: [listedIssue(3, { title: titles.issue })],
              nextCursor: null,
              labels: [],
              counts: { open: 1, closed: 0 },
            },
          };
        },
        pullRequestPage: async () => {
          reads.pages++;
          return {
            ok: true,
            value: {
              items: [listedPullRequest(12, { title: titles.pullRequest })],
              nextCursor: null,
              labels: [],
              counts: { open: 1, closed: 0 },
            },
          };
        },
        issuesByNumber: async (_, numbers) => {
          reads.rows++;
          const { title, state, closedAs } = requireValue(forge.issue, 'the forge issue');
          return { ok: true, value: numbers.includes(3) ? [listedIssue(3, { title, state, closedAs })] : [] };
        },
        pullRequestsByNumber: async () => {
          const { title, state } = requireValue(forge.pullRequest, 'the forge pull request');
          return { ok: true, value: [listedPullRequest(12, { title, state })] };
        },
        issueDetail: async () => {
          reads.issue++;
          return { ok: true, value: structuredClone(requireValue(forge.issue, 'the forge issue')) };
        },
        pullRequestDetail: async () => {
          reads.pullRequest++;
          return { ok: true, value: structuredClone(requireValue(forge.pullRequest, 'the forge pull request')) };
        },
        directAction: (_, action) => {
          const answer = deferred<ForgeResult<string>>();
          actions.push({ action, answer: answer.resolve, fail: answer.reject });
          return answer.promise;
        },
      },
      events.emit,
    ),
  });
  render(<App />);
  const action = (count: number) =>
    waitFor(() => {
      assert.equal(actions.length, count, 'direct actions asked for');
      return actions[count - 1];
    });
  return { user: userEvent.setup(), action, reads };
}

export const issuePane = () => within(forgeSidebar()).getByRole('region', { name: t('issueDetail') });
export const pullPane = () => within(forgeSidebar()).getByRole('region', { name: t('pullRequestDetail') });
export const forgeName = testForge.name;
export const mergeButtons = () =>
  within(within(pullPane()).getByRole('region', { name: t('mergeRequirements') }))
    .queryAllByRole('button')
    .map(button => button.textContent);
export const failure = (detail: string): ForgeResult<string> => ({
  ok: false,
  error: { kind: 'transient', detail },
});

export async function openIssue(forge: Forge) {
  const view = renderWorkbench(forge);
  await view.user.click(
    await within(await screen.findByRole('complementary', { name: forgeName })).findByRole('button', {
      name: titles.issue,
    }),
  );
  await detailHeading(issuePane(), titles.issue, 3);
  return view;
}
export async function openPullRequest(forge: Forge) {
  const view = renderWorkbench(forge);
  await view.user.click(
    within(await screen.findByRole('complementary', { name: forgeName })).getByRole('tab', {
      name: t('pullRequestsTab'),
    }),
  );
  await view.user.click(await within(forgeSidebar()).findByRole('button', { name: titles.pullRequest }));
  await detailHeading(pullPane(), titles.pullRequest, 12);
  return view;
}
