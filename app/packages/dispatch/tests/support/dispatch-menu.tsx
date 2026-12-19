import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createLocalization, Language } from '../../../localization/localization';
import { Localization } from '../../../localization/renderer';
import { RunState } from '../../../terminal/contract';
import { requireValue } from '../../../kit/require-value';
import { PanelType } from '../../../panel-types/contract';
import { DispatchButton } from '../../renderer';
import { buildDefaultSettingsByWorkflow, type DispatchPanel, type SettingsByWorkflow } from '../../contract';

export const { t, translate } = createLocalization(Language.en);

const panelWithRun = (id: string, type: PanelType, state: RunState = RunState.running) => ({
  id,
  type,
  run: { id: `run-${id}`, projectId: 'project', panelId: id, state, title: `${id} session` },
});
const project = {
  id: 'project',
  residentPanels: [
    panelWithRun('resident-claude', PanelType.claude),
    panelWithRun('stopped-codex', PanelType.codex, RunState.stopped),
  ],
  ephemeralPanels: [
    panelWithRun('ephemeral-codex', PanelType.codex, RunState.starting),
    panelWithRun('shell', PanelType.terminal),
  ],
};
const issue = { number: 7, title: 'Fix it' };

export interface MenuSetup {
  settingsByWorkflow?: SettingsByWorkflow;
  lastDispatchPanels?: ReadonlyMap<string, DispatchPanel>;
}

export function renderDispatchMenu({
  settingsByWorkflow = buildDefaultSettingsByWorkflow(),
  lastDispatchPanels = new Map(),
}: MenuSetup = {}) {
  const user = userEvent.setup();
  render(
    <Localization language={Language.en}>
      <DispatchButton
        project={project}
        issue={issue}
        open
        setOpen={() => {}}
        host={{
          workflows: settingsByWorkflow,
          openMenuShortcut: 'Mod+D',
          locateShortcut: 'Mod+L',
          lastDispatchPanels,
          rememberLastDispatchPanel: () => {},
          onDispatched: () => {},
          locate: () => {},
          report: () => {},
        }}
      />
    </Localization>,
  );
  const menu = () => screen.getByRole('menu', { name: t('dispatchMenu', { number: issue.number }) });
  const commandItems = () =>
    within(menu())
      .queryAllByRole('menuitem')
      .filter(item => item.closest('[role=menu]') === menu());
  const panelsMenu = (command = 'implement') => screen.queryByRole('menu', { name: t('dispatchPanels', { command }) });
  const panelItems = (command = 'implement') => {
    const shown = panelsMenu(command);
    return shown ? within(shown).getAllByRole('menuitem') : [];
  };
  return {
    user,
    menu,
    commandItems,
    panelsMenu,
    panelItems,
    expand: (skill = 'implement') =>
      user.hover(
        requireValue(
          commandItems().find(item => shownTextParts(item)[0] === skill),
          `the ${skill} command`,
        ),
      ),
    unavailablePanelItems: () =>
      panelItems()
        .filter(item => item.getAttribute('aria-disabled') === 'true')
        .map(shownTextParts),
    preview: (command: string) =>
      requireValue(panelsMenu(command)?.querySelector('.dispatch-preview'), `the preview of ${command}`),
    cursorItem: () => document.getElementById(menu().getAttribute('aria-activedescendant') ?? ''),
  };
}

export const shownTextParts = (element: Element): string[] =>
  [...element.childNodes].flatMap(node => {
    if (!(node instanceof Element)) return node.textContent ? [node.textContent] : [];
    if (node.getAttribute('aria-hidden') === 'true') return [];
    if (node.getAttribute('role') === 'img') return [node.getAttribute('aria-label') ?? ''];
    return node.children.length ? shownTextParts(node) : [node.textContent ?? ''];
  });
