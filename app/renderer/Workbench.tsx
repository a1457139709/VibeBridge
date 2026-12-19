import { HoverHints } from './common/HoverHints';
import { Localization, useLocalization } from '../packages/localization/renderer';
import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type {} from '../desktop-api';
import { buildDefaultProjectDraft, isPanelLimitReached } from '../shared/model';
import { Language } from '../packages/localization/localization';
import type { Snapshot } from '../snapshot';
import { useProjectNavigation } from './projects/ProjectNavigation';
import { useForgeSidebar } from './forge/ForgeSidebar';
import { fitRegions, useWindowWidth, type Region, type WidestOnResize } from '../packages/sidebars/renderer';
import { Setup } from './projects/Setup';
import {
  Workspace,
  usePanelLocation,
  configureTerminals,
  reconcileTerminals,
  applyTerminalEvent,
  setTerminalLanguage,
  type WorkspaceActions,
} from '../packages/workspace/renderer';
import { Notices, useNotices } from '../packages/ui/notices';
import { SettingsPage, type SettingsPageActions } from './settings/SettingsPage';
import { SettingsConflictDialog } from './settings/SettingsConflict';
import { shortcutActionSchema, toShortcutBinding, ShortcutAction } from '../packages/shortcuts/contract';
import type { SettingsCategory } from '../shared/settings/settings';
import { toErrorMessage } from '../packages/kit/caught-error';
import { createAppearanceApplier } from '../packages/appearance/renderer';
import { useMainProcessConnection } from './common/main-process';
import { useWindowEvent } from '../packages/ui/window-events';

function applyLanguage(language: Language) {
  document.documentElement.lang = language;
  setTerminalLanguage(language);
}

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  return (
    <Localization language={snapshot?.settings.language ?? Language.en}>
      <WorkbenchView snapshot={snapshot} setSnapshot={setSnapshot} />
    </Localization>
  );
}

function WorkbenchView({
  snapshot,
  setSnapshot,
}: {
  snapshot: Snapshot | undefined;
  setSnapshot(snapshot: Snapshot): void;
}) {
  const { t } = useLocalization();
  const [draft, setDraft] = useState(buildDefaultProjectDraft);
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [initialSettingsCategory, setInitialSettingsCategory] = useState<SettingsCategory>();
  const settingsPage = useRef<SettingsPageActions>(null);
  const leavingSettings = useRef(false);
  const workspace = useRef<WorkspaceActions>(null);
  const { notices, report, dismiss } = useNotices();
  const location = usePanelLocation({
    snapshot: snapshot,
    activateProject: id => window.workbench.activateProject(id),
    showWorkbench: () => setSetupOpen(false),
    report,
  });
  const adoptLanguage = (next: Snapshot) => {
    if (next.settings.language !== snapshot?.settings.language) applyLanguage(next.settings.language);
  };
  useMainProcessConnection({
    onConnected(initial) {
      configureTerminals(
        createAppearanceApplier({
          root: document.documentElement,
          colorScheme: matchMedia('(prefers-color-scheme: dark)'),
        }),
        report,
      );
      setSnapshot(initial);
      location.applySnapshot(initial);
      if (!initial.projects.length) location.leaveWorkbench(() => setSetupOpen(true));
      initial.errors.forEach(message => report(message));
      reconcileTerminals(initial.projects);
      adoptLanguage(initial);
    },
    onEventReceived(event) {
      if (event.kind === 'snapshot') {
        reconcileTerminals(event.snapshot.projects);
        adoptLanguage(event.snapshot);
        flushSync(() => {
          setSnapshot(event.snapshot);
          location.applySnapshot(event.snapshot);
        });
        workspace.current?.applySnapshot(event.snapshot);
      } else if (event.kind === 'error') report(event.message);
      applyTerminalEvent(event);
    },
    onFailed: error => report(toErrorMessage(error)),
  });
  async function leaveSettings(action: () => void = () => {}) {
    if (leavingSettings.current) return;
    leavingSettings.current = true;
    try {
      if ((await settingsPage.current?.requestLeave()) ?? true) {
        if (setupOpen) setSettingsOpen(false);
        else location.returnToWorkbench(() => setSettingsOpen(false));
        action();
      }
    } catch (error) {
      report(toErrorMessage(error));
    } finally {
      leavingSettings.current = false;
    }
  }
  const navigate = (action: () => void) => {
    if (settingsOpen) void leaveSettings(action);
    else action();
  };
  const openSettings = (category?: SettingsCategory) => {
    if (settingsOpen) {
      if (category) settingsPage.current?.showCategory(category);
    } else
      location.leaveWorkbench(() => {
        setInitialSettingsCategory(category);
        setSettingsOpen(true);
      });
  };
  const openLaunchCommands = () => openSettings('launchCommands');
  const toggleSettings = () => {
    if (settingsOpen) void leaveSettings();
    else openSettings();
  };
  const openProject = (id: string) => navigate(() => location.openProject(id));
  const openSetup = () => navigate(() => location.leaveWorkbench(() => setSetupOpen(true)));
  const locatePanel = (projectId: string, panelId: string, runId?: string) =>
    navigate(() => location.locatePanel(projectId, panelId, runId));
  const windowWidth = useWindowWidth();
  const [lastResized, setLastResized] = useState<Region>('navigation');
  const widestOnResize: WidestOnResize = region => {
    setLastResized(region);
    return fits[region].widest;
  };
  const navigation = useProjectNavigation({
    snapshot: snapshot,
    page: chooseNavigationPage(settingsOpen, setupOpen),
    view: location.view,
    openProject: openProject,
    openBindingPane: project =>
      navigate(() => {
        if (snapshot?.activeProjectId !== project.id) location.openProject(project.id);
        forgeSidebar.openBindingPane(project);
      }),
    locatePanel,
    openSetup: openSetup,
    toggleSettings,
    widestOnResize,
    report,
  });
  const active = snapshot?.projects.find(project => project.id === snapshot.activeProjectId);
  const forgeSidebar = useForgeSidebar({
    snapshot: snapshot,
    project: setupOpen ? undefined : active,
    locatePanel,
    widestOnResize,
    report,
  });
  const fits = fitRegions(
    windowWidth,
    {
      navigation: navigation.width,
      forgeSidebar: forgeSidebar.shown ? forgeSidebar.width : 0,
      detail: forgeSidebar.detail.shown ? forgeSidebar.detail.width : 0,
    },
    lastResized,
  );
  const conflictCategory = snapshot?.settingsConflicts[0]?.category;
  useWindowEvent(
    'keydown',
    event => {
      if (
        !snapshot ||
        !document.hasFocus() ||
        (event.target instanceof Element && event.target.closest('[data-shortcut-recorder]')) ||
        document.querySelector('dialog[open]')
      )
        return;
      const binding = toShortcutBinding(event);
      const action = shortcutActionSchema.options.find(action => snapshot.settings.shortcuts[action] === binding);
      if (!action) return;
      let handled = false;
      if (action === ShortcutAction.settings) {
        toggleSettings();
        handled = true;
      } else if (action === ShortcutAction.toggleForgeSidebar) handled = forgeSidebar.toggle();
      else if (action === ShortcutAction.openDispatchMenu || action === ShortcutAction.locateDispatchedPanel)
        handled = forgeSidebar.runIssueShortcut(action);
      else if (
        !settingsOpen &&
        (action === ShortcutAction.nextProject || action === ShortcutAction.previousProject) &&
        snapshot.projects.length
      ) {
        const index = snapshot.projects.findIndex(project => project.id === snapshot.activeProjectId);
        const next =
          (index + (action === ShortcutAction.nextProject ? 1 : -1) + snapshot.projects.length) %
          snapshot.projects.length;
        openProject(snapshot.projects[next].id);
        handled = true;
      } else if (!settingsOpen && !setupOpen) handled = workspace.current?.runShortcut(action) ?? false;
      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  let workbenchPage: ReactNode;
  if (!snapshot) workbenchPage = <div className="empty">{t('opening')}</div>;
  else if (setupOpen)
    workbenchPage = (
      <Setup
        defaultLayout={snapshot.settings.defaultLayout}
        draft={draft}
        changeDraft={setDraft}
        cancel={() => location.returnToWorkbench(() => setSetupOpen(false))}
        onSetupFinished={id => {
          setDraft(buildDefaultProjectDraft());
          openProject(id);
        }}
        openProject={openProject}
        report={report}
        openLaunchCommands={openLaunchCommands}
      />
    );
  else if (active)
    workbenchPage = (
      <Workspace
        ref={workspace}
        visible={!settingsOpen}
        key={active.id}
        project={active}
        atPanelLimit={isPanelLimitReached(active)}
        report={report}
        openLaunchCommands={openLaunchCommands}
        location={location}
      />
    );
  else
    workbenchPage = (
      <div className="empty">
        <p>{t('welcome')}</p>
        <button className="primary" onClick={openSetup}>
          {t('createProject')}
        </button>
      </div>
    );
  return (
    <div className="app">
      <header className="system-bar">
        <div className="system-brand">
          {navigation.toggleButton}
          <span className="wordmark">VibeBridge</span>
        </div>
        {forgeSidebar.button}
      </header>
      <div
        className={`app-body ${forgeSidebar.shown && forgeSidebar.overlay ? 'forge-sidebar-yield' : ''} ${forgeSidebar.detail.squeeze ? 'forge-detail-squeeze' : ''}`}
        style={{
          '--navigation-width': `${fits.navigation.width}px`,
          '--forge-sidebar-width': `${fits.forgeSidebar.width}px`,
          '--forge-detail-width': `${fits.detail.width}px`,
        }}
      >
        {navigation.sidebar}
        <main>
          <div
            className={`workbench-page ${location.locating ? 'locating-panel' : ''}`}
            hidden={settingsOpen}
            inert={settingsOpen}
          >
            {workbenchPage}
          </div>
          {snapshot && settingsOpen && (
            <SettingsPage
              ref={settingsPage}
              settings={snapshot.settings}
              initialCategory={initialSettingsCategory}
              report={report}
              back={() => void leaveSettings()}
            />
          )}
        </main>
        {forgeSidebar.sidebar}
      </div>
      <Notices notices={notices} dismiss={dismiss} />
      <HoverHints />
      {conflictCategory && !settingsOpen && (
        <SettingsConflictDialog category={conflictCategory} openSettings={() => openSettings(conflictCategory)} />
      )}
    </div>
  );
}

function chooseNavigationPage(settingsOpen: boolean, setupOpen: boolean) {
  if (settingsOpen) return 'settings';
  if (setupOpen) return 'setup';
  return 'workbench';
}
