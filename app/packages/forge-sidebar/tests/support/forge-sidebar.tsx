import assert from 'node:assert/strict';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type SidebarPreferences, Sidebar } from '../../../sidebars/contract';
import type { SidebarProject } from '../../contract';
import type { ForgeResult, RepositoryChoices } from '../../../forge/contract';
import {
  buildHostSettings,
  provideWorkbench,
  renderForgeSidebar,
  workbenchEvents,
  type HostClient,
  type HostSnapshot,
} from './host';
import { forgeSidebarData, type ForgeAnswers } from './forge-answers';
import { testForge, testForgeView, testForgeRepository } from './forge';
import { requireValue } from '../../../kit/require-value';
import { requireInstance, selectElement } from './elements';
import { t } from './localization';
import { queryForgeSidebar } from './sidebar-queries';
import { PanelType } from '../../../panel-types/contract';
import { RunState } from '../../../terminal/contract';

const project = (
  id: string,
  name: string,
  repository: SidebarProject['repository'],
): SidebarProject & { name: string } => ({
  id,
  name,
  directory: `/work/${id}`,
  ephemeralPanels: [],
  repository,
  ...testForgeView,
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

export function renderWorkbench(
  forgeSidebar: SidebarPreferences = { visible: false, width: 380 },
  api: Partial<HostClient> & ForgeAnswers = {},
) {
  const snapshot: HostSnapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar,
    activeProjectId: 'bound',
    settings: buildHostSettings(),
    projects: [
      project('bound', boundProject, testForgeRepository('ada/bound')),
      project('unbound', unboundProject, null),
    ],
  };
  const events = workbenchEvents();
  const publish = () => events.emit({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
  const saved: SidebarPreferences[] = [];
  const choices: ForgeResult<RepositoryChoices> = {
    ok: true,
    value: { account: 'ada', origin: null, repositories: [testForgeRepository('ada/unbound')] },
  };
  const { fetchRepositoryChoices: repositoryChoices, issuePage, ...calls } = api;
  provideWorkbench({
    subscribe: events.subscribe,
    saveSidebar: async (sidebar, preferences) => {
      if (sidebar === Sidebar.forgeSidebar) saved.push(preferences);
      snapshot[sidebar] = preferences;
      publish();
    },
    ...forgeSidebarData(
      {
        repositoryChoices: repositoryChoices ?? (async () => choices),
        issuePage: issuePage ?? (() => new Promise(() => {})),
      },
      events.emit,
    ),
    ...calls,
  });
  renderForgeSidebar(snapshot);
  return { user: userEvent.setup(), saved, snapshot, publish };
}

export const boundProject = 'Bound project',
  unboundProject = 'Unbound project';
export const showSidebar = t('openForgeSidebar', { forge: testForge.name }),
  hideSidebar = t('closeForgeSidebar', { forge: testForge.name });
export const shownSidebar = () =>
  waitFor(() => {
    const element = queryForgeSidebar();
    assert.ok(element, 'the sidebar is shown');
    return element;
  });
export const openedSidebar = () => requireValue(queryForgeSidebar(), 'the opened sidebar');
export const toggle = () => requireInstance(selectElement('.system-bar').lastElementChild, HTMLButtonElement);
export const bindButton = (root: HTMLElement) =>
  requireInstance(within(root).getByRole('button', { name: t('bind') }), HTMLButtonElement);

export async function editProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: t('projectMenu', { name }) }));
  await user.click(screen.getByRole('menuitem', { name: t('editProject') }));
  return screen.getByRole('dialog', { name: t('editProject') });
}
