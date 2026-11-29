import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { defaultSettings } from '../../app/shared/settings/settings';
import type { Layout, PanelView, Snapshot, WorkbenchEvent } from '../../app/shared/model';
import { stubLayoutApis } from './support/no-layout';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { t } from './support/localization';
import { selectElement } from './support/elements';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  window.HTMLElement.prototype.checkVisibility = () => true;
});

const title = (id: string) => `Session ${id}`;

const panel = (id: string): PanelView => ({
  id,
  agent: 'codex',
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'starting', title: title(id) },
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
    .filter(item => item.getAttribute('aria-pressed') === 'true');
const residentActions = (id: string) => within(selectElement(`.canvas [data-panel-id="${id}"] .panel-actions`));

test('expanding and collapsing a tray panel leaves the maximized resident panel maximized and the layout unchanged', async () => {
  const user = renderWorkbench();
  await screen.findByRole('region', { name: t('panelTray') });
  await user.click(residentActions('left').getByRole('button', { name: t('enlargePanel') }));
  await user.click(card('first-ephemeral'));
  assert.deepEqual(expandedCards(), [card('first-ephemeral')]);
  await user.click(screen.getByRole('button', { name: t('collapsePanel') }));
  assert.deepEqual(expandedCards(), []);
  assert.ok(residentActions('left').getByRole('button', { name: t('restorePanel') }));
  assert.deepEqual(user.savedLayouts, []);
});
