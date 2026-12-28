import './support/dom';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { buildDefaultSettings } from '../../app/shared/settings/settings';
import { buildDefaultProjectDraft } from '../../app/shared/model';
import { encodeMessage } from '../../app/shared/messages';
import { Localization } from '../../app/renderer/common/Localization';
import { Notices, useNotices } from '../../app/renderer/common/Notices';
import { SettingsPage } from '../../app/renderer/settings/SettingsPage';
import { ProjectSetup } from '../../app/renderer/projects/ProjectSetup';
import { provideWorkbench } from './support/workbench';
import { createLocalization } from '../../app/shared/localization/localization';
import { t } from './support/localization';

const zh = createLocalization('zh-CN').t;
const notices = (translate = t) => within(screen.getByRole('region', { name: translate('notices') }));

afterEach(cleanup);

test('switching language preserves project input and old notice identity and expiry while the save notice uses the new language', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  function Harness() {
    const [settings, setSettings] = useState(buildDefaultSettings);
    const [draft, setDraft] = useState(buildDefaultProjectDraft);
    const { notices, report, dismiss } = useNotices();
    provideWorkbench({
      chooseDirectory: async () => {
        throw new Error(encodeMessage('environmentFailed'));
      },
      saveSettings: async patch => {
        const next = { ...settings, ...patch };
        setSettings(next);
        return { ok: true, settings: next };
      },
    });
    return (
      <Localization language={settings.language}>
        <ProjectSetup
          draft={draft}
          changeDraft={setDraft}
          defaultLayout="auto"
          cancel={() => {}}
          onSetupFinished={() => {}}
          openProject={() => {}}
          report={report}
          openLaunchCommands={() => {}}
        />
        <SettingsPage settings={settings} ref={null} leaveSettings={() => {}} report={report} />
        <Notices notices={notices} dismiss={dismiss} />
      </Localization>
    );
  }
  render(<Harness />);
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: t('projectName') });
  fireEvent.change(input, { target: { value: 'Untitled task 原样' } });
  fireEvent.paste(input, { clipboardData: { getData: () => 'line\nbreak' } });
  assert.ok(screen.getByRole('textbox', { name: t('projectName'), description: t('nameControls') }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('chooseDirectory') }));
  });
  const notice = notices().getByRole('alert');
  assert.equal(notice.textContent?.includes(t('environmentFailed')), true);
  act(() => context.mock.timers.tick(4000));
  fireEvent.change(screen.getByRole('combobox', { name: t('language') }), { target: { value: 'zh-CN' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('save') }));
  });
  assert.equal(screen.getByRole<HTMLInputElement>('textbox', { name: zh('projectName') }), input);
  assert.equal(input.value, 'Untitled task 原样');
  assert.ok(screen.getByRole('textbox', { name: zh('projectName'), description: zh('nameControls') }));
  assert.equal(notices(zh).getByRole('alert'), notice);
  assert.equal(notice.textContent?.includes(zh('environmentFailed')), true);
  const saved = notices(zh).getByRole('status');
  assert.equal(saved.textContent?.includes(zh('settingsSaved')), true);
  act(() => context.mock.timers.tick(999));
  assert.equal(notices(zh).getByRole('alert'), notice);
  act(() => context.mock.timers.tick(1));
  assert.equal(notices(zh).queryByRole('alert'), null);
  assert.equal(notices(zh).getByRole('status'), saved);
  act(() => context.mock.timers.tick(1000));
  assert.equal(notices(zh).queryByRole('status'), null);
});
