import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { defaultSettings } from '../../app/shared/settings/settings';
import type { Layout, PanelView, Snapshot, WorkbenchEvent } from '../../app/shared/model';
import { stubLayoutApis } from './support/no-layout';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { t } from './support/localization';
import { selectElement } from './support/elements';
import { nameIncluding, summaryEntryName } from './support/accessible-names';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  window.HTMLElement.prototype.checkVisibility = () => true;
});

const title = (id: string) => `Session ${id}`;

const panel = (id: string): PanelView => ({
  id,
  agent: 'codex',
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'running', title: title(id) },
  status: 'done',
});

function renderWorkbench() {
  const savedLayouts: (Layout | null)[] = [];
  const snapshot: Snapshot = {
    navigation: { visible: true, width: 212 },
    forgeSidebar: { visible: false, width: 380 },
    activeProjectId: 'project',
    settings: defaultSettings(),
    settingsConflicts: [],
    startupTheme: 'light',
    resolvedTheme: 'light',
    errors: [],
    projects: [
      {
        id: 'project',
        name: 'Expand project',
        directory: '/work/expand',
        layout: { axis: 'row', ratio: 0.5, first: { panel: 'left' }, second: { panel: 'right' } },
        panels: [panel('left'), panel('right')],
        tray: [panel('first-ephemeral'), panel('second-ephemeral')],
        repository: null,
        ...testForgeView,
      },
    ],
  };
  const listeners = new Set<(event: WorkbenchEvent) => void>();
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reportRendererReady: async () => {},
    activateProject: async () => {},
    saveSidebar: async () => {},
    saveLayout: async (...request) => {
      savedLayouts.push(request[1]);
    },
  });
  render(<App />);
  return Object.assign(userEvent.setup(), {
    snapshot,
    savedLayouts,
    publish: () =>
      act(() => {
        for (const listener of listeners) listener({ kind: 'snapshot', snapshot: structuredClone(snapshot) });
      }),
  });
}

const tray = () => screen.getByRole('region', { name: t('panelTray') });
const card = (id: string) => within(tray()).getByRole('button', { name: nameIncluding(title(id)) });
const expandedCards = () =>
  within(tray())
    .getAllByRole('button')
    .filter(item => item.getAttribute('aria-pressed') === 'true')
    .map(item => item.dataset.trayPanelId);
const residentActions = (id: string) => within(selectElement(`.canvas [data-panel-id="${id}"] .panel-actions`));

test('expanding and collapsing a tray panel leaves the maximized resident panel maximized and the layout unchanged', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(residentActions('left').getByRole('button', { name: t('enlargePanel') }));
  await user.click(card('first-ephemeral'));
  assert.deepEqual(expandedCards(), ['first-ephemeral']);
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  assert.deepEqual(expandedCards(), []);
  assert.ok(residentActions('left').getByRole('button', { name: t('restorePanel') }));
  assert.deepEqual(user.savedLayouts, []);
});

test('the maximize shortcut does nothing while a tray panel is expanded', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  await user.keyboard('{Meta>}{Enter}{/Meta}');
  assert.deepEqual(expandedCards(), ['first-ephemeral']);
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  assert.ok(residentActions('left').getByRole('button', { name: t('enlargePanel') }));
  assert.ok(residentActions('right').getByRole('button', { name: t('enlargePanel') }));
});

test("an expanded tray panel's header offers collapse and close but no maximize", async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  assert.deepEqual(
    residentActions('first-ephemeral')
      .getAllByRole('button')
      .map(action => action.getAttribute('aria-label')),
    [t('collapsePanel'), t('closePanel')],
  );
});

test('expanding another tray panel collapses the expanded one', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  await user.click(card('second-ephemeral'));
  assert.deepEqual(expandedCards(), ['second-ephemeral']);
});

test('locating a resident panel collapses the expanded tray panel and moves the temporary maximize to it', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(residentActions('left').getByRole('button', { name: t('enlargePanel') }));
  await user.click(card('first-ephemeral'));
  await user.click(screen.getByRole('button', { name: summaryEntryName(4, 'done') }));
  await user.click(
    within(screen.getByRole('dialog', { name: t('done') })).getByRole('button', {
      name: nameIncluding(title('right')),
    }),
  );
  assert.deepEqual(expandedCards(), []);
  assert.ok(residentActions('right').getByRole('button', { name: t('restorePanel') }));
});

test('a tray panel that leaves the tray while expanded is not expanded when it returns', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  const [project] = user.snapshot.projects;
  const [expanded, ...rest] = project.tray;
  project.tray = rest;
  await user.publish();
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
  project.tray = [expanded, ...rest];
  await user.publish();
  assert.deepEqual(expandedCards(), []);
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
});

const toggleExpandShortcut = '{Meta>}j{/Meta}';
const inputTarget = () => selectElement('.canvas [data-input-target]').dataset.panelId;

test('the expand shortcut collapses the expanded tray panel and returns input to the resident panel selected before it', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(residentActions('right').getByRole('button', { name: t('enlargePanel') }));
  await user.click(card('first-ephemeral'));
  await user.keyboard(toggleExpandShortcut);
  assert.deepEqual(expandedCards(), []);
  assert.equal(inputTarget(), 'right');
});

test('the expand shortcut expands the tray panel expanded last while it is still in the tray', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  await user.keyboard(toggleExpandShortcut);
  assert.deepEqual(expandedCards(), ['first-ephemeral']);
  assert.equal(inputTarget(), 'first-ephemeral');
});

test('the expand shortcut expands the rightmost tray panel once the panel expanded last has left the tray', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(card('first-ephemeral'));
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  const [project] = user.snapshot.projects;
  project.tray = [panel('third-ephemeral'), ...project.tray.filter(item => item.id !== 'first-ephemeral')];
  await user.publish();
  await user.keyboard(toggleExpandShortcut);
  assert.deepEqual(expandedCards(), ['second-ephemeral']);
});

test('the expand shortcut is taken and leaves the workspace unchanged when the tray is empty', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  const [project] = user.snapshot.projects;
  project.tray = [];
  await user.publish();
  assert.equal(fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }), false);
  assert.equal(screen.queryByRole('button', { name: t('collapsePanel') }), null);
  assert.equal(screen.queryByRole('alert'), null);
  assert.equal(inputTarget(), 'left');
  assert.deepEqual(user.savedLayouts, []);
});
