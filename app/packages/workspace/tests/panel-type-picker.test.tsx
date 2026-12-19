import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { encodeMessage } from '../../localization/messages';
import { createLocalization, Language } from '../../localization/localization';
import { PanelType, panelTypeDefinitions, panelTypes } from '../../panel-types/contract';
import { RunState } from '../../terminal/contract';
import { provideWorkbench, renderWorkspace, stubLayoutApis, t } from './support/workspace';

before(stubLayoutApis);
afterEach(cleanup);

const failed = {
  panel: { id: 'panel', type: PanelType.pi },
  launch: {
    outcome: 'failed' as const,
    run: { id: 'run', panelId: 'panel', projectId: 'project', state: RunState.failed },
    panelType: PanelType.pi,
  },
};

const piButton = { name: (name: string) => name.endsWith(panelTypeDefinitions.pi.name) };
const hostReason = 'host timeout',
  thrown = 'Panel limit';

async function openPicker(language: Language = Language.en) {
  const shown = renderWorkspace({
    project: { id: 'project', layout: null, residentPanels: [], ephemeralPanels: [] },
    language,
  });
  await shown.user.click(screen.getByRole('button', { name: createLocalization(language).t('addPanel') }));
  return shown;
}
const picker = (language: Language = Language.en) =>
  screen.queryByRole('dialog', { name: createLocalization(language).t('addPanel') });

test('a failed launch keeps the picker open with feedback that leads to Agent settings', async () => {
  provideWorkbench({ addPanel: async () => failed });
  const { user, openLaunchCommands } = await openPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, t('launchFailed'));
  assert.ok(picker(), 'the panel is not added, so the picker stays open');
  await user.click(screen.getByRole('button', { name: t('openLaunchCommands') }));
  assert.equal(picker(), null);
  assert.deepEqual(openLaunchCommands, ['opened']);
});

test('the launch failure and its settings entry are localized', async () => {
  provideWorkbench({ addPanel: async () => failed });
  const { user } = await openPicker(Language['zh-CN']);
  await user.click(screen.getByRole('button', piButton));
  const zh = createLocalization(Language['zh-CN']);
  assert.equal(screen.getByRole('alert').textContent, zh.t('launchFailed'));
  assert.ok(screen.getByRole('button', { name: zh.t('openLaunchCommands') }));
});

test('an error that is not a launch failure offers no settings entry', async () => {
  provideWorkbench({
    addPanel: async () => {
      throw new Error(thrown);
    },
  });
  const { user } = await openPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, thrown);
  assert.equal(screen.queryByRole('button', { name: t('openLaunchCommands') }), null);
});

test('an unconfirmed launch reports its reason without suggesting the Agent settings are wrong', async () => {
  provideWorkbench({
    addPanel: async () => ({
      panel: { id: 'panel', type: PanelType.pi },
      launch: {
        outcome: 'unconfirmed',
        panelType: PanelType.pi,
        run: { id: 'run', panelId: 'panel', projectId: 'project', state: RunState.starting },
        reason: encodeMessage('launchUnconfirmed', { reason: hostReason }),
      },
    }),
  });
  const { user } = await openPicker();
  await user.click(screen.getByRole('button', piButton));
  assert.equal(screen.getByRole('alert').textContent, t('launchUnconfirmed', { reason: hostReason }));
  assert.equal(screen.queryByRole('button', { name: t('openLaunchCommands') }), null);
  assert.ok(picker(), 'the panel is not added, so the picker stays open');
});

test('the picker lists every panel type in definition order', async () => {
  await openPicker();
  const options = panelTypes.map(type =>
    screen.getByRole('button', { name: (name: string) => name.endsWith(panelTypeDefinitions[type].name) }),
  );
  const following = options
    .slice(1)
    .map((option, index) => Boolean(options[index].compareDocumentPosition(option) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.ok(following.every(Boolean));
});
