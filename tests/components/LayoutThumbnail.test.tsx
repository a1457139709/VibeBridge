import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { App } from '../../app/renderer/Workbench';
import { buildDefaultSettings } from '../../app/shared/settings/settings';
import { type Layout, type PanelView, type ProjectView, type Snapshot } from '../../app/shared/model';
import { panelTypeDefinitions } from '../../app/shared/panel-types';
import type { ProcessingState } from '../../app/packages/agent-status/processing-state';
import { stubLayoutApis } from './support/no-layout';
import { provideWorkbench } from './support/workbench';
import { testForgeView } from './support/forge';
import { t } from './support/localization';
import { expandedCards, tray } from './support/panel-tray';
import { nameIncluding } from './support/accessible-names';

afterEach(cleanup);
before(() => {
  stubLayoutApis();
  window.HTMLElement.prototype.checkVisibility = () => true;
});

const title = (id: string) => `Session ${id}`;

const panel = (id: string, type: PanelView['type'], status: ProcessingState): PanelView => ({
  id,
  type,
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'running', title: title(id) },
  status,
});
const untitledPanel = (id: string, type: PanelView['type'], status: ProcessingState): PanelView => ({
  id,
  type,
  run: { id: `run-${id}`, panelId: id, projectId: 'project', state: 'running' },
  status,
});

const threeResidents: Layout = {
  axis: 'row',
  ratio: 0.6,
  first: { panel: 'left' },
  second: { axis: 'column', ratio: 0.25, first: { panel: 'top-right' }, second: { panel: 'bottom-right' } },
};
const residents = [
  panel('left', 'codex', 'needs-input'),
  panel('top-right', 'claude', 'busy'),
  untitledPanel('bottom-right', 'pi', 'error'),
];
const ephemeral = [panel('first-ephemeral', 'codex', 'done')];

function renderWorkbench(project: Pick<ProjectView, 'layout' | 'residentPanels' | 'ephemeralPanels'>) {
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
        name: 'Thumbnail project',
        directory: '/work/thumbnail',
        ...project,
        repository: null,
        ...testForgeView,
      },
    ],
  };
  provideWorkbench({
    fetchSnapshot: async () => structuredClone(snapshot),
    reportRendererReady: async () => {},
    activateProject: async () => {},
    saveSidebar: async () => {},
    saveLayout: async () => {},
  });
  render(<App />);
  return userEvent.setup();
}

const thumbnail = () => screen.findByRole('group', { name: t('layoutThumbnail') });
const tileName = (type: PanelView['type'], session: string) =>
  t('panelTitle', { panelType: panelTypeDefinitions[type].name, title: session });
const tile = async (id: string) => within(await thumbnail()).getByRole('button', { name: nameIncluding(title(id)) });
const currentTiles = async () =>
  within(await thumbnail())
    .getAllByRole('button')
    .filter(item => item.getAttribute('aria-current') === 'true')
    .map(item => item.getAttribute('aria-label'));

test('the layout thumbnail draws one tile per resident panel, placed as the layout arranges them', async () => {
  renderWorkbench({ layout: threeResidents, residentPanels: residents, ephemeralPanels: ephemeral });
  const tiles = within(await thumbnail()).getAllByRole('button');
  assert.deepEqual(
    tiles.map(item => item.getAttribute('aria-label')),
    [tileName('codex', title('left')), tileName('claude', title('top-right')), tileName('pi', t('untitled'))],
  );
  assert.deepEqual(
    tiles.map(item => [item.style.left, item.style.top, item.style.width, item.style.height]),
    [
      ['0%', '0%', '60%', '100%'],
      ['60%', '0%', '40%', '25%'],
      ['60%', '25%', '40%', '75%'],
    ],
  );
});

test('a tile shows a status mark only for a panel needing attention', async () => {
  renderWorkbench({ layout: threeResidents, residentPanels: residents, ephemeralPanels: ephemeral });
  const marks = within(await thumbnail())
    .getAllByRole('button')
    .map(item => within(item).queryByRole('img')?.getAttribute('aria-label'));
  assert.deepEqual(marks, [t('needs-input'), undefined, t('error')]);
});

test("hovering a tile shows the panel's session title, or the untitled placeholder", async () => {
  const user = renderWorkbench({ layout: threeResidents, residentPanels: residents, ephemeralPanels: ephemeral });
  await user.hover(await tile('top-right'));
  assert.equal((await screen.findByRole('tooltip')).textContent, title('top-right'));
  await user.hover(within(await thumbnail()).getByRole('button', { name: tileName('pi', t('untitled')) }));
  assert.equal((await screen.findByRole('tooltip', { name: t('untitled') })).textContent, t('untitled'));
});

test('clicking a tile selects its resident panel and collapses the expanded tray panel', async () => {
  const user = renderWorkbench({ layout: threeResidents, residentPanels: residents, ephemeralPanels: ephemeral });
  assert.deepEqual(await currentTiles(), [tileName('codex', title('left'))]);
  await user.click(within(tray()).getByRole('button', { name: nameIncluding(title('first-ephemeral')) }));
  assert.deepEqual(expandedCards(), ['first-ephemeral']);
  assert.deepEqual(await currentTiles(), [], 'no tile is current while a tray panel is expanded');
  await user.click(await tile('top-right'));
  assert.deepEqual(expandedCards(), []);
  assert.deepEqual(await currentTiles(), [tileName('claude', title('top-right'))]);
});

test('an empty tray stays shown beside the thumbnail with its empty-area hint', async () => {
  renderWorkbench({ layout: threeResidents, residentPanels: residents, ephemeralPanels: [] });
  await thumbnail();
  assert.ok(screen.getByRole('region', { name: t('panelTray'), description: t('trayHint') }));
});

test('a tray holding panels drops the empty-area hint, and with no resident panels there is no thumbnail', async () => {
  renderWorkbench({ layout: null, residentPanels: [], ephemeralPanels: ephemeral });
  await screen.findByRole('button', { name: nameIncluding(title('first-ephemeral')) });
  assert.ok(screen.getByRole('region', { name: t('panelTray'), description: '' }));
  assert.equal(screen.queryByRole('group', { name: t('layoutThumbnail') }), null);
});

test('a project with no panels shows neither the thumbnail nor the tray', async () => {
  renderWorkbench({ layout: null, residentPanels: [], ephemeralPanels: [] });
  await screen.findByRole('button', { name: t('addPanel') });
  assert.equal(screen.queryByRole('group', { name: t('layoutThumbnail') }), null);
  assert.equal(screen.queryByRole('region', { name: t('panelTray') }), null);
});
