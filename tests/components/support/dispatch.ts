import assert from 'node:assert/strict';
import { screen, waitFor, within } from '@testing-library/react';
import {
  buildDefaultSettingsByWorkflow,
  dispatchMethodOptions,
  listDispatchCommands,
  type DispatchRecordView,
  type DispatchRequest,
  type DispatchResult,
} from '#packages/dispatch/domain';
import type { IssueDetail } from '#packages/forge/domain';
import { issue, page, renderWorkbench, summary } from './forge-lists';
import { testForgeCapabilities, testForgeUrl } from './forge';
import { shownTextParts } from './elements';
import { requireValue } from '../../../app/renderer/common/required';
import { type Snapshot } from '#shared/model';
import { type PanelType, panelTypeDefinitions } from '#shared/panel-types';
import type { ProcessingState } from '#packages/agent-status/processing-state';
import { t } from './localization';
import { forgeSidebar } from './sidebar-queries';

type DispatchMethod = (typeof dispatchMethodOptions)[number]['method'];
const formatMethod = (method: DispatchMethod) =>
  t(requireValue(dispatchMethodOptions.find(item => item.method === method)?.label, `the label of ${method}`));

const [firstCommand] = listDispatchCommands({
  settingsByWorkflow: buildDefaultSettingsByWorkflow(),
  panels: [],
  issueNumber: 9,
  invertMethod: false,
});
export const newPanelTypes = firstCommand.options.map(option => option.panelType);

export const trayTitle = 'Fix it',
  residentTitle = 'Alpha session';

export function withPanels(snapshot: Snapshot) {
  const alpha = snapshot.projects[0];
  alpha.residentPanels[0].status = 'ready';
  alpha.residentPanels.push({ id: 'idle', type: 'pi' });
  alpha.ephemeralPanels.push({
    id: 'tray',
    type: 'claude',
    status: 'busy',
    run: { id: 'tray-run', panelId: 'tray', projectId: 'alpha', state: 'running', title: trayTitle },
  });
}

export const panelOf = (request: DispatchRequest) =>
  request.dispatchPanel.kind === 'existing' ? request.dispatchPanel.panelId : 'new-panel';

export async function listed(
  dispatch: (projectId: string, request: DispatchRequest) => Promise<DispatchResult> = async (_, request) => ({
    panelId: panelOf(request),
    submitted: true,
  }),
  change: (snapshot: Snapshot) => void = () => {},
) {
  const requests: [string, DispatchRequest][] = [];
  const f = renderWorkbench(testForgeCapabilities, {
    dispatchIssue: async (projectId, request) => {
      requests.push([projectId, request]);
      return dispatch(projectId, request);
    },
    reportForgeRowResting: async () => {},
  });
  const first = await f.request(1);
  withPanels(f.snapshot);
  change(f.snapshot);
  f.publish();
  first.answer(page([issue(9), issue(8, { state: 'closed', closedAs: 'completed' })]));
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
  panelType: 'codex',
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
export const commandNamed = (skill: string, methods: DispatchMethod[] = ['submit', 'fill']) => ({
  name: (name: string) =>
    name.startsWith(skill) && methods.some(method => name.slice(skill.length).trim() === formatMethod(method)),
});
export const newPanelName = (panelType: PanelType) =>
  t('dispatchNew', { panelType: panelTypeDefinitions[panelType].name });
export const command = (skill: string, method: DispatchMethod) => [skill, formatMethod(method)];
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
  prerequisiteCount: extra.prerequisites?.length ?? 0,
  followUps: [],
  followUpCount: extra.followUps?.length ?? 0,
  closingPullRequests: [],
  links: {
    issuePrefix: `${testForgeUrl}/ada/alpha/issues/`,
    pullRequestPrefix: `${testForgeUrl}/ada/alpha/pull/`,
  },
  canWrite: true,
  ...extra,
});
