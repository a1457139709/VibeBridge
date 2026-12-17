import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { useEffect, useState } from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useProjectNavigation } from '../../app/renderer/projects/ProjectNavigation';
import { Localization } from '../../app/renderer/common/Localization';
import { buildDefaultSettings } from '../../app/main/persistence/settings';
import type { Snapshot, WorkbenchEvent } from '../../app/shared/model';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { requireValue } from '../../app/renderer/common/required';
import { createLocalization } from '../../app/shared/localization/localization';
import { t } from './support/localization';
import { selectElement } from './support/elements';

afterEach(cleanup);

const states = ['ready', 'busy', 'needs-input', 'done', 'error'] as const;

const startingRun = {
  id: 'starting',
  panelId: 'starting',
  projectId: 'project',
  state: 'starting',
  title: 'Session starting',
} as const;

const shellRun = {
  id: 'shell',
  panelId: 'shell',
  projectId: 'project',
  state: 'running',
  title: 'red@Mac: ~/project',
} as const;

test("navigation reads each panel view's state, exposes all five states to keyboard users, shows none for panels without one, and keeps background updates", async () => {
  const snapshot: Snapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: false, width: 380 },
    activeProjectId: 'project',
    settings: buildDefaultSettings(),
    settingsConflicts: [],
    startupTheme: 'light',
    resolvedTheme: 'light',
    errors: [],
    projects: [
      {
        id: 'project',
        name: 'Project',
        directory: '/project',
        layout: null,
        residentPanels: [
          ...states.map(id => ({
            id,
            type: 'codex' as const,
            run: { id, panelId: id, projectId: 'project', state: 'running' as const, title: `Session ${id}` },
            status: id,
          })),
          {
            id: 'starting',
            type: 'codex',
            run: startingRun,
          },
          {
            id: 'shell',
            type: 'terminal',
            run: shellRun,
          },
        ],
        ephemeralPanels: [],
        repository: null,
        ...testForgeView,
      },
    ],
  };
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  const located: string[] = [];
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    saveSidebar: async (sidebar, preferences) => {
      snapshot[sidebar] = preferences;
    },
  });
  function Navigation() {
    const [state, setState] = useState<Snapshot>();
    useEffect(() => {
      void window.workbench.fetchSnapshot().then(setState);
      return window.workbench.subscribe(event => {
        if (event.kind === 'snapshot') setState(event.snapshot);
      });
    }, []);
    return (
      <Localization language={state?.settings.language ?? 'en'}>
        <NavigationView state={state} />
      </Localization>
    );
  }
  function NavigationView({ state }: { state: Snapshot | undefined }) {
    const navigation = useProjectNavigation({
      snapshot: state,
      page: 'workbench',
      view: () => ({ selected: 'done' }),
      openProject: () => {},
      openBindingPane: () => {},
      locatePanel: (_project, panel) => located.push(panel),
      openSetup: () => {},
      toggleSettings: () => {},
      widestOnResize: () => Infinity,
      report: () => {},
    });
    return (
      <>
        {navigation.toggleButton}
        {navigation.sidebar}
      </>
    );
  }
  render(<Navigation />);
  const user = userEvent.setup();
  for (const label of states.map(state => t(state))) {
    const icon = await screen.findByRole('img', { name: label });
    const entry = requireValue(icon.closest('button'), 'the entry button');
    assert.ok(entry.getAttribute('data-hint')?.includes(label));
    for (let step = 0; document.activeElement !== entry && step < 20; step++) await user.tab();
    assert.equal(document.activeElement, entry);
  }
  const starting = screen.getByRole('button', { name: startingRun.title });
  assert.equal(within(starting).queryByRole('img'), null);
  const shell = screen.getByRole('button', { name: shellRun.title });
  assert.equal(within(shell).queryByRole('img'), null);
  await user.click(selectElement('[data-locate-panel-id="done"]'));
  assert.deepEqual(located, ['done']);
  assert.ok(screen.getByRole('img', { name: t('done') }));
  const icons = screen.getAllByRole('img');
  const chinese = structuredClone(snapshot);
  chinese.settings.language = 'zh-CN';
  await act(async () => {
    for (const listener of listeners) listener({ kind: 'snapshot', snapshot: chinese });
  });
  assert.deepEqual(screen.getAllByRole('img'), icons);
  const chineseText = createLocalization('zh-CN').t;
  for (const label of states.map(state => chineseText(state))) {
    const icon = screen.getByRole('img', { name: label });
    assert.ok(requireValue(icon.closest('button'), 'the entry button').getAttribute('data-hint')?.includes(label));
  }
  await act(async () => {
    for (const listener of listeners) listener({ kind: 'snapshot', snapshot });
  });
  await user.click(screen.getByRole('button', { name: t('collapseNavigation') }));
  assert.equal(screen.getByRole('button', { name: t('expandNavigation') }).getAttribute('aria-expanded'), 'false');
  const updated = structuredClone(snapshot);
  updated.activeProjectId = 'elsewhere';
  updated.projects[0].residentPanels[1].status = 'needs-input';
  await act(async () => {
    for (const listener of listeners) listener({ kind: 'snapshot', snapshot: updated });
  });
  await user.click(screen.getByRole('button', { name: t('expandNavigation') }));
  assert.equal(screen.getAllByRole('img', { name: t('needs-input') }).length, 2);
  assert.ok(screen.getByRole('img', { name: t('done') }));
});
