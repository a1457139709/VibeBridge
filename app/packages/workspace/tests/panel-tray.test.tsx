import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen, within } from '@testing-library/react';
import { AttentionState } from '../../agent-status/contract';
import { createLocalization, Language } from '../../localization/localization';
import { PanelType, panelTypeDefinitions } from '../../panel-types/contract';
import { RunState } from '../../terminal/contract';
import { renderWorkspace, stubLayoutApis, t, type ShownPanel } from './support/workspace';

before(stubLayoutApis);
afterEach(cleanup);

const zh = createLocalization(Language['zh-CN']).t;
const parserTitle = 'Review the parser';

const panels: ShownPanel[] = [
  {
    id: 'titled',
    type: PanelType.claude,
    run: { id: 'run-titled', panelId: 'titled', projectId: 'project', state: RunState.running, title: parserTitle },
    status: AttentionState['needs-input'],
  },
  {
    id: 'untitled',
    type: PanelType.pi,
    run: { id: 'run-untitled', panelId: 'untitled', projectId: 'project', state: RunState.running },
    status: 'busy',
  },
  {
    id: 'shell',
    type: PanelType.terminal,
    run: { id: 'run-shell', panelId: 'shell', projectId: 'project', state: RunState.running },
  },
];

const renderTray = (language: Language) =>
  renderWorkspace({
    project: { id: 'project', layout: null, residentPanels: [], ephemeralPanels: panels },
    language,
  });

test("tray cards show each panel's type, session title or placeholder and any processing state, in tray order, with no add entry", () => {
  renderTray(Language.en);
  const tray = screen.getByRole('region', { name: t('panelTray') });
  const cards = within(tray).getAllByRole('button');
  assert.equal(cards.length, panels.length, 'the tray holds only panel cards');
  assert.deepEqual(
    cards.map(card => card.dataset.hint),
    [
      t('panelTitle', { panelType: panelTypeDefinitions.claude.name, title: parserTitle }),
      t('panelTitle', { panelType: panelTypeDefinitions.pi.name, title: t('untitled') }),
      t('panelTitle', { panelType: panelTypeDefinitions.terminal.name, title: t('untitled') }),
    ],
  );
  assert.ok(cards[0].classList.contains(PanelType.claude));
  assert.ok(cards[1].classList.contains(PanelType.pi));
  assert.ok(cards[2].classList.contains(PanelType.terminal));
  assert.deepEqual(
    cards.map(card => within(card).queryByRole('img')?.getAttribute('aria-label')),
    [t(AttentionState['needs-input']), t('busy'), undefined],
  );
  assert.deepEqual(
    cards.map(card => card.querySelector('.session-title')?.textContent),
    [parserTitle, t('untitled'), t('untitled')],
  );
});

test('clicking a collapsed card expands it, and clicking the expanded card collapses it', async () => {
  const { user } = renderTray(Language['zh-CN']);
  const tray = screen.getByRole('region', { name: zh('panelTray') });
  const [titled, untitled] = within(tray).getAllByRole('button');
  assert.equal(
    untitled.dataset.hint,
    zh('panelTitle', { panelType: panelTypeDefinitions.pi.name, title: zh('untitled') }),
  );
  const pressed = () => [titled, untitled].map(card => card.getAttribute('aria-pressed'));
  assert.deepEqual(pressed(), ['false', 'false']);
  await user.click(untitled);
  assert.deepEqual(pressed(), ['false', 'true']);
  await user.click(titled);
  assert.deepEqual(pressed(), ['true', 'false']);
  await user.click(titled);
  assert.deepEqual(pressed(), ['false', 'false']);
});
