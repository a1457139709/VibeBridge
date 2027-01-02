import { HoverHints } from './common/HoverHints';
import { Localization, useLocalization } from './common/Localization';
import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type {} from '#shared/api';
import { buildDefaultProjectDraft } from '#packages/projects/index';
import { Language } from '#packages/localization/index';
import type { Snapshot } from '#shared/snapshot';
import { useProjectNavigation } from './projects/ProjectNavigation';
import { useForgeSidebar } from './forge-sidebar/ForgeSidebar';
import { fitRegions, useWindowWidth, type Region, type RegionResizeStarter } from './common/region-widths';
import { ProjectSetup } from './projects/ProjectSetup';
import { Workspace, type WorkspaceActions } from './workspace/Workspace';
import { usePanelLocation } from './panels/panel-location';
import { Notices, useNotices } from './common/Notices';
import { SettingsPage, type SettingsPageActions } from './settings/SettingsPage';
import { SettingsConflictDialog } from './settings/SettingsConflictDialog';
import { shortcutActionSchema, toShortcutBinding, ShortcutAction } from '#packages/settings/shortcuts';
import type { SettingsCategory } from '#packages/settings/index';
import { configureTerminals, reconcileTerminals, applyTerminalEvent, setTerminalLanguage } from './panels/terminals';
import { toErrorMessage } from '#shared/caught-error';
import { createAppearanceApplier } from './appearance';
import { useMainProcessConnection } from './common/main-process';
import { useWindowEvent } from './common/window-events';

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
    snapshot,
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
  const [lastResizedRegion, setLastResizedRegion] = useState<Region>('navigation');
  const startRegionResize: RegionResizeStarter = region => {
    setLastResizedRegion(region);
    return regionFits[region].maxWidth;
  };
  const navigation = useProjectNavigation({
    snapshot,
    page: chooseNavigationPage(settingsOpen, setupOpen),
    view: location.resolveView,
    openProject,
    openBindingPane: project =>
      navigate(() => {
        if (snapshot?.activeProjectId !== project.id) location.openProject(project.id);
        forgeSidebar.openBindingPane(project);
      }),
    locatePanel,
    openSetup,
    toggleSettings,
    startRegionResize,
    report,
  });
  const activeProject = snapshot?.projects.find(project => project.id === snapshot.activeProjectId);
  const forgeSidebar = useForgeSidebar({
    snapshot,
    project: setupOpen ? undefined : activeProject,
    locatePanel,
    startRegionResize,
    report,
  });
  const regionFits = fitRegions(
    windowWidth,
    {
      navigation: navigation.width,
      forgeSidebar: forgeSidebar.shown ? forgeSidebar.width : 0,
      detail: forgeSidebar.detail.shown ? forgeSidebar.detail.width : 0,
    },
    lastResizedRegion,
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
      <ProjectSetup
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
  else if (activeProject)
    workbenchPage = (
      <Workspace
        ref={workspace}
        visible={!settingsOpen}
        key={activeProject.id}
        project={activeProject}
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
          '--navigation-width': `${regionFits.navigation.width}px`,
          '--forge-sidebar-width': `${regionFits.forgeSidebar.width}px`,
          '--forge-detail-width': `${regionFits.detail.width}px`,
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
              leaveSettings={() => void leaveSettings()}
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
