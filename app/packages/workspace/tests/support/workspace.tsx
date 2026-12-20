import { createRef, useState, type ComponentProps, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { fromPartial } from '@total-typescript/shoehorn';
import { Localization } from '../../../localization/renderer';
import { createLocalization, Language } from '../../../localization/localization';
import { createAppearanceApplier } from '../../../appearance/renderer';
import type { RunsClient } from '../../../runs/contract';
import {
  configureTerminals,
  usePanelLocation,
  Workspace,
  type PanelLocator,
  type WorkspaceActions,
} from '../../renderer';

export const { t } = createLocalization(Language.en);

export type ShownProject = ComponentProps<typeof Workspace>['project'];
export type ShownPanel = ShownProject['residentPanels'][number];

type WorkspaceClient = RunsClient &
  Pick<Window['workbench'], 'addPanel' | 'closePanel' | 'placeInLayout' | 'moveToTray' | 'saveLayout'>;

export function provideWorkbench(methods: Partial<WorkspaceClient>) {
  window.workbench = fromPartial(
    new Proxy(methods, {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        throw new Error(`Unexpected workbench call: ${String(key)}`);
      },
    }),
  );
}

export function stubLayoutApis() {
  for (const name of ['ResizeObserver', 'IntersectionObserver'] as const) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    });
  }
  const matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  for (const target of [globalThis, window])
    Object.assign(target, { matchMedia, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
  window.HTMLElement.prototype.checkVisibility = () => true;
}

export interface WorkspaceState {
  project: ShownProject | null;
  language: Language;
}

export function renderWorkspace({
  project,
  language = Language.en,
  atPanelLimit = false,
  before,
}: {
  project: ShownProject;
  language?: Language;
  atPanelLimit?: boolean;
  before?: ReactNode;
}) {
  const reported: string[] = [];
  const located: string[] = [];
  const openLaunchCommands: string[] = [];
  const workspace = createRef<WorkspaceActions>();
  const report = (message: string) => void reported.push(message);
  configureTerminals(
    createAppearanceApplier({
      root: document.documentElement,
      colorScheme: matchMedia('(prefers-color-scheme: dark)'),
    }),
    report,
  );
  const toSnapshot = (state: WorkspaceState) => ({
    projects: state.project ? [state.project] : [],
    activeProjectId: state.project?.id ?? null,
    settings: { language: state.language },
  });
  let location: PanelLocator | undefined;
  let changeState: (state: WorkspaceState) => void = () => {};
  function Harness() {
    const [state, setState] = useState<WorkspaceState>({ project, language });
    changeState = setState;
    const panelLocation = usePanelLocation({
      snapshot: toSnapshot(state),
      activateProject: async () => {},
      showWorkbench() {},
      report,
    });
    location = panelLocation;
    const locating: PanelLocator = {
      ...panelLocation,
      locatePanel(projectId, panelId, runId) {
        located.push(panelId);
        panelLocation.locatePanel(projectId, panelId, runId);
      },
    };
    return (
      <Localization language={state.language}>
        {before}
        {state.project && (
          <Workspace
            ref={workspace}
            key={state.project.id}
            project={state.project}
            atPanelLimit={atPanelLimit}
            report={report}
            openLaunchCommands={() => openLaunchCommands.push('opened')}
            location={locating}
            visible
          />
        )}
      </Localization>
    );
  }
  render(<Harness />);
  act(() => location?.applySnapshot(toSnapshot({ project, language })));
  return {
    reported,
    located,
    openLaunchCommands,
    workspace,
    user: userEvent.setup(),
    async update(state: WorkspaceState) {
      const next = structuredClone(state);
      await act(() => {
        changeState(next);
        location?.applySnapshot(toSnapshot(next));
      });
      act(() => workspace.current?.applySnapshot(toSnapshot(next)));
    },
  };
}
