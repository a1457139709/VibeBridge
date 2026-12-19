import assert from 'node:assert/strict';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../../app/renderer/Workbench';
import { buildDefaultSettings } from '../../../app/packages/settings/contract';
import type { SidebarPreferences } from '../../../app/packages/sidebars/contract';
import type { ProjectView, Snapshot, WorkbenchEvent } from '../../../app/snapshot';
import type { ForgeResult, RepositoryChoices } from '../../../app/packages/forge/contract';
import type { DesktopAPI } from '../../../app/desktop-api';
import { provideWorkbench } from './workbench';
import { forgeSidebarData, type ForgeAnswers } from './forge-sidebar-data';
import { testForge, testForgeView, testForgeRepository } from './forge';
import { requireValue } from '../../../app/packages/kit/require-value';
import { requireInstance, selectElement } from './elements';
import { t } from './localization';
import { queryForgeSidebar } from './sidebar-queries';

const project = (id: string, name: string, repository: ProjectView['repository']): ProjectView => ({
  id,
  name,
  directory: `/work/${id}`,
  layout: { panel: `${id}-panel` },
  ephemeralPanels: [],
  repository,
  ...testForgeView,
  residentPanels: [
    {
      id: `${id}-panel`,
      type: 'codex',
      run: { id: `${id}-run`, panelId: `${id}-panel`, projectId: id, state: 'running', title: `${name} session` },
    },
  ],
});

export function renderWorkbench(
  forgeSidebar: SidebarPreferences = { visible: false, width: 380 },
  api: Partial<DesktopAPI> & ForgeAnswers = {},
) {
  const snapshot: Snapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar,
    activeProjectId: 'bound',
    settings: buildDefaultSettings(),
    settingsConflicts: [],
    errors: [],
    projects: [
      project('bound', boundProject, testForgeRepository('ada/bound')),
      project('unbound', unboundProject, null),
    ],
  };
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  const publish = () => {
    for (const listener of listeners) listener({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
  };
  const saved: SidebarPreferences[] = [];
  const choices: ForgeResult<RepositoryChoices> = {
    ok: true,
    value: { account: 'ada', origin: null, repositories: [testForgeRepository('ada/unbound')] },
  };
  const { fetchRepositoryChoices: repositoryChoices, issuePage, ...calls } = api;
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    reportRendererReady: async () => {},
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    saveSidebar: async (sidebar, preferences) => {
      if (sidebar === 'forgeSidebar') saved.push(preferences);
      snapshot[sidebar] = preferences;
      publish();
    },
    activateProject: async id => {
      snapshot.activeProjectId = id;
      publish();
    },
    saveLayout: async () => {},
    inspectDirectory: async directory => ({ ok: true, directory, name: directory }),
    ...forgeSidebarData(
      {
        repositoryChoices: repositoryChoices ?? (async () => choices),
        issuePage: issuePage ?? (() => new Promise(() => {})),
      },
      event => {
        for (const listener of listeners) listener(event);
      },
    ),
    ...calls,
  });
  render(<App />);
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
