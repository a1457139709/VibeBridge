import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { fromPartial } from '@total-typescript/shoehorn';
import { createLocalization, Language } from '../../localization/localization';
import { Sidebar, type SidebarPreferences, type SidebarsClient } from '../contract';
import { useSidebarPreferences } from '../renderer';

const { t } = createLocalization(Language.en);

afterEach(cleanup);

function provideWorkbench(methods: Partial<SidebarsClient>) {
  window.workbench = fromPartial(methods);
}

const snapshot = {
  navigation: { visible: true, width: 212 },
  forgeSidebar: { visible: false, width: 380 },
};

function Navigation({ reported }: { reported: string[] }) {
  const { preferences, toggle } = useSidebarPreferences({
    sidebar: Sidebar.navigation,
    snapshot,
    edge: 1,
    widestOnResize: () => 1000,
    report: message => reported.push(message),
  });
  return (
    <button aria-label={t('projectNavigation')} aria-expanded={preferences.visible} onClick={toggle}>
      ☷
    </button>
  );
}

test('toggling a sidebar saves its preferences through the workbench', async () => {
  const saved: [Sidebar, SidebarPreferences][] = [];
  provideWorkbench({ saveSidebar: async (sidebar, preferences) => void saved.push([sidebar, preferences]) });
  render(<Navigation reported={[]} />);
  await userEvent.setup().click(screen.getByRole('button', { name: t('projectNavigation') }));
  assert.deepEqual(saved, [[Sidebar.navigation, { visible: false, width: 212 }]]);
  assert.equal(screen.getByRole('button', { name: t('projectNavigation') }).getAttribute('aria-expanded'), 'false');
});
