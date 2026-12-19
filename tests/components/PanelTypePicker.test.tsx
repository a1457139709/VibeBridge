import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach, mock } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { PanelTypePicker } from '../../app/renderer/workspace/PanelTypePicker';
import { Localization } from '../../app/packages/localization/renderer';
import { encodeMessage } from '../../app/packages/localization/messages';
import { panelTypeDefinitions, panelTypes } from '../../app/shared/panel-types';
import { createLocalization } from '../../app/packages/localization/localization';
import { t } from './support/localization';
import type { PanelCreation } from '../../app/shared/model';
import { provideWorkbench } from './support/workbench';

afterEach(cleanup);

const failed: PanelCreation = {
  panel: { id: 'panel', type: 'pi' },
  launch: {
    outcome: 'failed',
    run: { id: 'run', panelId: 'panel', projectId: 'project', state: 'failed' },
    panelType: 'pi',
  },
};

const piButton = { name: (name: string) => name.endsWith(panelTypeDefinitions.pi.name) };
const hostReason = 'host timeout',
  thrown = 'Panel limit';

function renderPicker(language: 'en' | 'zh-CN' = 'en') {
  const close = mock.fn(),
    onPanelAdded = mock.fn(),
    openLaunchCommands = mock.fn();
  render(
    <Localization language={language}>
      <PanelTypePicker projectId="project" atPanelLimit={false} {...{ close, onPanelAdded, openLaunchCommands }} />
    </Localization>,
  );
  return { user: userEvent.setup(), close, onPanelAdded, openLaunchCommands };
}

test('a failed launch keeps the picker open with feedback that leads to Agent settings', async () => {
  provideWorkbench({ addPanel: async () => failed });
  const { user, close, onPanelAdded, openLaunchCommands } = renderPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, t('launchFailed'));
  assert.equal(onPanelAdded.mock.callCount(), 0);
  await user.click(screen.getByRole('button', { name: t('openLaunchCommands') }));
  assert.equal(close.mock.callCount(), 1);
  assert.equal(openLaunchCommands.mock.callCount(), 1);
});

test('the launch failure and its settings entry are localized', async () => {
  provideWorkbench({ addPanel: async () => failed });
  const { user } = renderPicker('zh-CN');
  await user.click(screen.getByRole('button', piButton));
  const zh = createLocalization('zh-CN');
  assert.equal(screen.getByRole('alert').textContent, zh.t('launchFailed'));
  assert.ok(screen.getByRole('button', { name: zh.t('openLaunchCommands') }));
});

test('an error that is not a launch failure offers no settings entry', async () => {
  provideWorkbench({
    addPanel: async () => {
      throw new Error(thrown);
    },
  });
  const { user } = renderPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, thrown);
  assert.equal(screen.queryByRole('button', { name: t('openLaunchCommands') }), null);
});

test('an unconfirmed launch reports its reason without suggesting the Agent settings are wrong', async () => {
  provideWorkbench({
    addPanel: async () => ({
      panel: { id: 'panel', type: 'pi' },
      launch: {
        outcome: 'unconfirmed',
        panelType: 'pi',
        run: { id: 'run', panelId: 'panel', projectId: 'project', state: 'starting' },
        reason: encodeMessage('launchUnconfirmed', { reason: hostReason }),
      },
    }),
  });
  const { user, onPanelAdded } = renderPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, t('launchUnconfirmed', { reason: hostReason }));
  assert.equal(screen.queryByRole('button', { name: t('openLaunchCommands') }), null);
  assert.equal(onPanelAdded.mock.callCount(), 0);
});

test('the picker lists every panel type in definition order', () => {
  renderPicker();
  const options = panelTypes.map(type =>
    screen.getByRole('button', { name: (name: string) => name.endsWith(panelTypeDefinitions[type].name) }),
  );
  const following = options
    .slice(1)
    .map((option, index) => Boolean(options[index].compareDocumentPosition(option) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.ok(following.every(Boolean));
});
