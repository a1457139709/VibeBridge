import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { defaultSettings } from '../../app/shared/settings/settings';
import type { Layout, PanelView, Snapshot } from '../../app/shared/model';
import { stubLayoutApis } from './support/no-layout';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { t } from './support/localization';
import { selectElement } from './support/elements';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  window.HTMLElement.prototype.checkVisibility = () => true;
  document.hasFocus = () => true;
});

const panel = (id: string): PanelView => ({
  id,
  agent: 'codex',
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'running', title: `Session ${id}` },
  status: 'done',
});

const twoResidents: Layout = { axis: 'row', ratio: 0.5, first: { panel: 'left' }, second: { panel: 'right' } };

function renderWorkbench(layout: Layout | null, residents: string[], tray: string[]) {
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
        name: 'Ring project',
        directory: '/work/ring',
        layout,
        panels: residents.map(panel),
        tray: tray.map(panel),
        repository: null,
        ...testForgeView,
      },
    ],
  };
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    subscribe: () => () => {},
    reportRendererReady: async () => {},
    activateProject: async () => {},
    saveSidebar: async () => {},
    saveLayout: async (...request) => {
      savedLayouts.push(request[1]);
    },
  });
  render(<App />);
  return Object.assign(userEvent.setup(), { savedLayouts });
}

const shown = () => screen.findByRole('button', { name: t('addPanel') });
const expandedCards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-tray-panel-id]')]
    .filter(item => item.getAttribute('aria-pressed') === 'true')
    .map(item => item.dataset.trayPanelId);
const inputTarget = () => selectElement('[data-input-target]').dataset.panelId;
const position = () => ({ inputTarget: inputTarget(), expanded: expandedCards() });
const residentActions = (id: string) => within(selectElement(`.canvas [data-panel-id="${id}"] .panel-actions`));

test('the next-panel shortcut walks the resident panels, then the tray left to right, then wraps to the first resident panel', async () => {
  const user = renderWorkbench(twoResidents, ['left', 'right'], ['first-ephemeral', 'second-ephemeral']);
  await shown();
  const walked = [];
  for (let step = 0; step < 4; step++) {
    await user.keyboard('{Meta>}[BracketRight]{/Meta}');
    walked.push(position());
  }
  assert.deepEqual(walked, [
    { inputTarget: 'right', expanded: [] },
    { inputTarget: 'first-ephemeral', expanded: ['first-ephemeral'] },
    { inputTarget: 'second-ephemeral', expanded: ['second-ephemeral'] },
    { inputTarget: 'left', expanded: [] },
  ]);
  assert.deepEqual(user.savedLayouts, []);
});

test('the previous-panel shortcut walks the same ring backwards and wraps at both ends', async () => {
  const user = renderWorkbench(twoResidents, ['left', 'right'], ['first-ephemeral', 'second-ephemeral']);
  await shown();
  const walked = [];
  for (let step = 0; step < 5; step++) {
    await user.keyboard('{Meta>}[BracketLeft]{/Meta}');
    walked.push(position());
  }
  assert.deepEqual(walked, [
    { inputTarget: 'second-ephemeral', expanded: ['second-ephemeral'] },
    { inputTarget: 'first-ephemeral', expanded: ['first-ephemeral'] },
    { inputTarget: 'right', expanded: [] },
    { inputTarget: 'left', expanded: [] },
    { inputTarget: 'second-ephemeral', expanded: ['second-ephemeral'] },
  ]);
});

test('walking from a tray panel back to a resident panel collapses it and selects that resident panel', async () => {
  const user = renderWorkbench(twoResidents, ['left', 'right'], ['first-ephemeral']);
  await shown();
  await user.click(screen.getByRole('button', { name: name => name.includes('Session first-ephemeral') }));
  await user.keyboard('{Meta>}[BracketLeft]{/Meta}');
  assert.deepEqual(position(), { inputTarget: 'right', expanded: [] });
  await user.keyboard('{Meta>}{Enter}{/Meta}');
  assert.ok(residentActions('right').getByRole('button', { name: t('restorePanel') }));
});

test('walking to another resident panel moves the temporary maximize to it', async () => {
  const user = renderWorkbench(twoResidents, ['left', 'right'], ['first-ephemeral']);
  await shown();
  await user.click(residentActions('left').getByRole('button', { name: t('enlargePanel') }));
  await user.keyboard('{Meta>}[BracketRight]{/Meta}');
  assert.equal(inputTarget(), 'right');
  assert.ok(residentActions('right').getByRole('button', { name: t('restorePanel') }));
});

test('with a single resident panel the panel shortcuts stay where they are', async () => {
  const user = renderWorkbench({ panel: 'only' }, ['only'], []);
  await shown();
  await user.keyboard('{Meta>}[BracketRight]{/Meta}');
  await user.keyboard('{Meta>}[BracketLeft]{/Meta}');
  assert.deepEqual(position(), { inputTarget: 'only', expanded: [] });
});

test('with a single tray panel and no resident panels the panel shortcuts keep it expanded', async () => {
  const user = renderWorkbench(null, [], ['only-ephemeral']);
  await shown();
  await user.click(screen.getByRole('button', { name: name => name.includes('Session only-ephemeral') }));
  await user.keyboard('{Meta>}[BracketRight]{/Meta}');
  await user.keyboard('{Meta>}[BracketLeft]{/Meta}');
  assert.deepEqual(position(), { inputTarget: 'only-ephemeral', expanded: ['only-ephemeral'] });
});

test('with tray panels, no resident panels and nothing expanded, the next-panel shortcut expands the first tray panel', async () => {
  const user = renderWorkbench(null, [], ['first-ephemeral', 'second-ephemeral', 'third-ephemeral']);
  await shown();
  await user.keyboard('{Meta>}[BracketRight]{/Meta}');
  assert.deepEqual(position(), { inputTarget: 'first-ephemeral', expanded: ['first-ephemeral'] });
});

test('with tray panels, no resident panels and nothing expanded, the previous-panel shortcut steps back from before the ring', async () => {
  const user = renderWorkbench(null, [], ['first-ephemeral', 'second-ephemeral', 'third-ephemeral']);
  await shown();
  await user.keyboard('{Meta>}[BracketLeft]{/Meta}');
  assert.deepEqual(position(), { inputTarget: 'second-ephemeral', expanded: ['second-ephemeral'] });
});
