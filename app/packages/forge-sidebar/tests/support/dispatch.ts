import assert from 'node:assert/strict';
import { screen, waitFor, within } from '@testing-library/react';
import type { DispatchRecordView, DispatchRequest } from '../../../dispatch/contract';
import { type IssueDetail, ListState } from '../../../forge/contract';
import { issue, page, renderWorkbench, summary } from './forge-lists';
import { testForgeCapabilities, testForgeUrl } from './forge';
import { shownTextParts } from './elements';
import { requireValue } from '../../../kit/require-value';
import type { HostSnapshot } from './host';
import {
  PanelType,
  panelTypeDefinitions,
  dispatchMethodLabels,
  DispatchMethod,
  DispatchableType,
} from '../../../panel-types/contract';
import type { ProcessingState } from '../../../agent-status/contract';
import { t } from './localization';
import { forgeSidebar } from './sidebar-queries';
import { RunState } from '../../../terminal/contract';

export const trayTitle = 'Fix it',
  residentTitle = 'Alpha session';

export function withPanels(snapshot: HostSnapshot) {
  const alpha = snapshot.projects[0];
  alpha.residentPanels[0].status = 'ready';
  alpha.residentPanels.push({ id: 'idle', type: PanelType.pi });
  alpha.ephemeralPanels.push({
    id: 'tray',
    type: PanelType.claude,
    status: 'busy',
    run: { id: 'tray-run', panelId: 'tray', projectId: 'alpha', state: RunState.running, title: trayTitle },
  });
}

export const panelOf = (request: DispatchRequest) =>
  request.dispatchPanel.kind === 'existing' ? request.dispatchPanel.panelId : 'new-panel';

export async function listed(
  dispatch: (
    projectId: string,
    request: DispatchRequest,
  ) => Promise<{ method: DispatchMethod; panelId: string }> = async (_, request) => ({
    method: DispatchMethod.submit,
    panelId: panelOf(request),
  }),
  change: (snapshot: HostSnapshot) => void = () => {},
) {
  const requests: [string, DispatchRequest][] = [];
  const f = renderWorkbench(testForgeCapabilities, {
    dispatch: async (projectId, request) => {
      requests.push([projectId, request]);
      return dispatch(projectId, request);
    },
    issueDetail: () => new Promise(() => {}),
    reportForgeRowResting: async () => {},
  });
  const first = await f.request(1);
  withPanels(f.snapshot);
  change(f.snapshot);
  f.publish();
  first.answer(page([issue(9), issue(8, { state: ListState.closed, closedAs: 'completed' })]));
  await waitFor(() => assert.ok(within(forgeSidebar()).getAllByRole('listitem').length === 2));
  return { ...f, dispatches: requests };
}
export const row = (number: number) =>
  requireValue(
    within(forgeSidebar())
      .getAllByRole('listitem')
      .find(item => within(item).queryByRole('button', { name: summary(number).title })),
    `the row of #${number}`,
  );
export const issueButton = (number: number) => within(row(number)).getByRole('button', { name: summary(number).title });
export const dispatchButton = (number: number) => within(row(number)).getByRole('button', { name: t('dispatch') });
export const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
export const record = (
  issue: number,
  location: DispatchRecordView['location'],
  extra: Partial<DispatchRecordView> = {},
): DispatchRecordView => ({
  issueNumber: issue,
  dispatchedAt: hoursAgo(3),
  panelType: DispatchableType.codex,
  skill: 'implement',
  sessionId: `019a7c2e-${issue}000-7d1f-9b3e-5c6a2f8e4d10`,
  location,
  ...extra,
});
export const menu = (number = 9) => screen.getByRole('menu', { name: t('dispatchMenu', { number }) });
export const cursor = () => {
  const id = menu().getAttribute('aria-activedescendant');
  return shownTextParts(requireValue(document.getElementById(id ?? ''), 'the menu cursor'));
};
export const panelsMenu = (command: string) => screen.getByRole('menu', { name: t('dispatchPanels', { command }) });
export const commandNamed = (
  skill: string,
  methods: DispatchMethod[] = [DispatchMethod.submit, DispatchMethod.fill],
) => ({
  name: (name: string) =>
    name.startsWith(skill) &&
    methods.some(method => name.slice(skill.length).trim() === t(dispatchMethodLabels[method])),
});
export const newPanelName = (panelType: PanelType) =>
  t('dispatchNew', { panelType: panelTypeDefinitions[panelType].name });
export const command = (skill: string, method: DispatchMethod) => [skill, t(dispatchMethodLabels[method])];
export const newPanelItemParts = (panelType: PanelType) => [newPanelName(panelType), t('ephemeralPanel')];
export const panelItemParts = ({
  panelType,
  status,
  title,
  resident,
}: {
  panelType: PanelType;
  status: ProcessingState;
  title: string;
  resident: boolean;
}) => [
  panelTypeDefinitions[panelType].name,
  t(status),
  title,
  t(status),
  t(resident ? 'residentPanel' : 'ephemeralPanel'),
];

export const issueDetail = (number: number, extra: Partial<IssueDetail> = {}): IssueDetail => ({
  ...summary(number),
  url: `${testForgeUrl}/ada/alpha/issues/${number}`,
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
  links: {
    issuePrefix: `${testForgeUrl}/ada/alpha/issues/`,
    pullRequestPrefix: `${testForgeUrl}/ada/alpha/pull/`,
  },
  canWrite: true,
  ...extra,
});
