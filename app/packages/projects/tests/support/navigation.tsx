import { fromAny } from '@total-typescript/shoehorn';
import { render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { Localization } from '../../../localization/renderer';
import { Language } from '../../../localization/localization';
import type { PanelLocation } from '../../../workspace/renderer';
import type { RepositoryReference } from '../../../forge/contract';
import { useProjectNavigation, type NavigationProject, type NavigationSnapshot } from '../../renderer';

export const testForge = { name: 'Test Forge' };
export const testForgeRepository = (path: string, id = `id-${path}`): RepositoryReference => ({
  forge: fromAny('test-forge'),
  host: 'forge.test',
  id,
  path,
});

export const buildNavigationSnapshot = (
  projects: NavigationProject[],
  activeProjectId: string | null = projects[0]?.id ?? null,
): NavigationSnapshot<NavigationProject> => ({
  navigation: { visible: true, width: 212 },
  forgeSidebar: { visible: false, width: 380 },
  activeProjectId,
  projects,
});

interface NavigationOptions {
  language?: Language;
  view?: PanelLocation['view'];
}

export function renderNavigation(
  state: NavigationSnapshot<NavigationProject>,
  { language = Language.en, view = () => ({}) }: NavigationOptions = {},
) {
  const located: string[] = [];
  function Navigation({ snapshot }: { snapshot: NavigationSnapshot<NavigationProject> }) {
    const navigation = useProjectNavigation({
      snapshot,
      page: 'workbench',
      view,
      openProject: () => {},
      openBindingPane: () => {},
      locatePanel: (project, panelId) => located.push(`${project}/${panelId}`),
      openSetup: () => {},
      toggleSettings: () => {},
      widestOnResize: () => Infinity,
      report: () => {},
    });
    return navigation.sidebar;
  }
  const result = render(
    <Localization language={language}>
      <Navigation snapshot={state} />
    </Localization>,
  );
  const show = (next: NavigationSnapshot<NavigationProject>) =>
    result.rerender(
      <Localization language={language}>
        <Navigation snapshot={next} />
      </Localization>,
    );
  return { located, result, show, user: userEvent.setup() };
}
