import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { PanelTray } from '../../app/renderer/workspace/PanelTray';
import { Localization } from '../../app/renderer/common/Localization';
import { type PanelView } from '../../app/shared/model';
import { panelTypeDefinitions } from '../../app/shared/panel-types';
import { localize } from '../../app/shared/localization/localization';
import { t } from './support/localization';

afterEach(cleanup);

const zh = localize('zh-CN').t;
const parserTitle = 'Review the parser';

const panels: PanelView[] = [
  {
    id: 'titled',
    type: 'claude',
    run: { id: 'run-titled', panelId: 'titled', projectId: 'project', state: 'running', title: parserTitle },
    status: 'needs-input',
  },
  {
    id: 'untitled',
    type: 'pi',
    run: { id: 'run-untitled', panelId: 'untitled', projectId: 'project', state: 'running' },
    status: 'busy',
  },
  {
    id: 'shell',
    type: 'terminal',
    run: { id: 'run-shell', panelId: 'shell', projectId: 'project', state: 'running' },
  },
];

function renderTray(language: 'en' | 'zh-CN', expandedPanelId?: string) {
  const calls: string[] = [];
  const view = (expanded?: string) => (
    <Localization language={language}>
      <PanelTray
        ephemeralPanels={panels}
        expandedPanelId={expanded}
        landedPanelId={undefined}
        expand={id => calls.push(`expand:${id}`)}
        collapse={() => calls.push('collapse')}
      />
    </Localization>
  );
  const result = render(view(expandedPanelId));
  return { calls, rerender: (expanded?: string) => result.rerender(view(expanded)), user: userEvent.setup() };
}

test("tray cards show each panel's type, session title or placeholder and any processing state, in tray order, with no add entry", () => {
  renderTray('en');
  const tray = screen.getByRole('region', { name: t('panelTray') });
  const cards = within(tray).getAllByRole('button');
  assert.equal(cards.length, panels.length, 'the tray holds only panel cards');
  assert.deepEqual(
    cards.map(card => card.dataset.hint),
    [
      t('agentPanelTitle', { panelType: panelTypeDefinitions.claude.name, title: parserTitle }),
      t('agentPanelTitle', { panelType: panelTypeDefinitions.pi.name, title: t('untitled') }),
      t('agentPanelTitle', { panelType: panelTypeDefinitions.terminal.name, title: t('untitled') }),
    ],
  );
  assert.ok(cards[0].classList.contains('claude'));
  assert.ok(cards[1].classList.contains('pi'));
  assert.ok(cards[2].classList.contains('terminal'));
  assert.deepEqual(
    cards.map(card => within(card).queryByRole('img')?.getAttribute('aria-label')),
    [t('needs-input'), t('busy'), undefined],
  );
  assert.deepEqual(
    cards.map(card => card.querySelector('.session-title')?.textContent),
    [parserTitle, t('untitled'), t('untitled')],
  );
});

test('clicking a collapsed card expands it, and clicking the expanded card collapses it', async () => {
  const { calls, rerender, user } = renderTray('zh-CN');
  const tray = screen.getByRole('region', { name: zh('panelTray') });
  const [titled, untitled] = within(tray).getAllByRole('button');
  assert.equal(
    untitled.dataset.hint,
    zh('agentPanelTitle', { panelType: panelTypeDefinitions.pi.name, title: zh('untitled') }),
  );
  assert.deepEqual(
    [titled, untitled].map(card => card.getAttribute('aria-pressed')),
    ['false', 'false'],
  );
  await user.click(untitled);
  assert.deepEqual(calls, ['expand:untitled']);
  rerender('untitled');
  assert.deepEqual(
    [titled, untitled].map(card => card.getAttribute('aria-pressed')),
    ['false', 'true'],
  );
  await user.click(titled);
  await user.click(untitled);
  assert.deepEqual(calls, ['expand:untitled', 'expand:titled', 'collapse']);
});
