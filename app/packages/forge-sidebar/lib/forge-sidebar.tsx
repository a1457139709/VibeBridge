import { useLocalization } from '../../localization/renderer';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { SidebarCollapseIcon, SidebarExpandIcon } from '@primer/octicons-react';
import { formatShortcut, type IssueShortcutAction, type Shortcuts } from '../../shortcuts/contract';
import { Coexistence, Sidebar, type CoexistenceSettings, type SidebarPreferences } from '../../sidebars/contract';
import type { SidebarProject } from '../contract';
import { clampRegionWidth, useSidebarPreferences, type WidestOnResize } from '../../sidebars/renderer';
import { focusAfterUpdate } from '../../ui/focus';
import { BindingChangePane, UnboundProjectPane } from './sidebar-binding';
import { ForgeLists, defaultListsView, type DetailHost, type ForgeListsActions, type ListsView } from './forge-lists';
import { SidebarHead } from './sidebar-head';
import type { DispatchPanel, SettingsByWorkflow } from '../../dispatch/contract';
import { capturePointer } from '../../ui/pointer-capture';
import { requireValue } from '../../kit/require-value';
import type { ReportNotice } from '../../ui/notices';
import './forge-sidebar.css';

interface ForgeSidebarSnapshot extends Record<Sidebar, SidebarPreferences> {
  settings: CoexistenceSettings & { shortcuts: Shortcuts; workflows: SettingsByWorkflow };
}

interface Host<P extends SidebarProject> {
  snapshot: ForgeSidebarSnapshot | undefined;
  project: P | undefined;
  locatePanel(projectId: string, panelId: string): void;
  widestOnResize: WidestOnResize;
  report: ReportNotice;
}

const detailWidth = { initial: 640, min: 420 };

export function useForgeSidebar<P extends SidebarProject>(host: Host<P>) {
  const { t } = useLocalization();
  const { snapshot, project } = host;
  const {
    preferences,
    toggle: togglePreferences,
    startResize,
  } = useSidebarPreferences({
    sidebar: Sidebar.forgeSidebar,
    snapshot,
    edge: -1,
    widestOnResize: host.widestOnResize,
    report: host.report,
  });
  const element = useRef<HTMLElement>(null);
  const [changingBindingOf, setChangingBindingOf] = useState<string>();
  const [detailOpenIn, setDetailOpenIn] = useState<string>();
  const [width, setWidth] = useState(detailWidth.initial);
  const [lastDispatchPanels, setLastDispatchPanels] = useState<ReadonlyMap<string, DispatchPanel>>(new Map());
  const listsActions = useRef<ForgeListsActions>(null);
  const [listsViews, setListsViews] = useState<ReadonlyMap<string, ListsView>>(new Map());
  const detail: DetailHost = {
    onDetailOpenChange: open => setDetailOpenIn(open ? bindingKey : undefined),
    startResize(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = event.clientX,
        from = requireValue(event.currentTarget.parentElement, 'the issue detail').getBoundingClientRect().width,
        widest = host.widestOnResize('detail');
      capturePointer(event.currentTarget, event.pointerId, {
        move: pointer => setWidth(clampRegionWidth(from - (pointer.clientX - start), detailWidth.min, widest)),
        finish: () => {},
      });
    },
  };
  const sidebarOpen = preferences.visible && !!project;
  const bindingKey = project && toBindingKey(project);
  const listsShownFor = sidebarOpen && changingBindingOf !== bindingKey ? bindingKey : undefined;
  if (detailOpenIn !== undefined && detailOpenIn !== listsShownFor) setDetailOpenIn(undefined);
  const detailOpen = detailOpenIn !== undefined && detailOpenIn === listsShownFor;
  function toggle() {
    if (!project) return false;
    const opening = !preferences.visible;
    let opened = false;
    focusAfterUpdate(
      () => {
        opened = togglePreferences();
      },
      () => (opening && opened ? element.current : null),
    );
    return true;
  }
  function openBindingPane(target: P) {
    const key = toBindingKey(target);
    focusAfterUpdate(
      () => {
        setChangingBindingOf(key);
        if (!preferences.visible) togglePreferences();
      },
      () => (key ? null : element.current),
    );
  }
  const runIssueShortcut = (action: IssueShortcutAction) =>
    !!element.current?.contains(document.activeElement) && (listsActions.current?.runIssueShortcut(action) ?? false);
  const label = project
    ? t(preferences.visible ? 'closeForgeSidebar' : 'openForgeSidebar', {
        forge: project.forge.name,
      })
    : t('toggleForgeSidebar');
  const toggleShortcut = snapshot?.settings.shortcuts.toggleForgeSidebar;
  const overlay = snapshot?.settings.sidebarCoexistence === Coexistence.overlay;
  const renderSidebarContent = (project: P, snapshot: ForgeSidebarSnapshot) => {
    if (project.repository && changingBindingOf === bindingKey)
      return (
        <>
          <SidebarHead title={project.repository.path} />
          <BindingChangePane
            key={toDirectoryKey(project)}
            project={{ ...project, repository: project.repository }}
            back={() => {
              setChangingBindingOf(undefined);
              requireValue(element.current, 'the forge sidebar').focus();
            }}
          />
        </>
      );
    if (project.repository && bindingKey)
      return (
        <ForgeLists
          ref={listsActions}
          key={bindingKey}
          view={listsViews.get(bindingKey) ?? defaultListsView}
          rememberView={view => setListsViews(views => new Map(views).set(bindingKey, view))}
          project={{ ...project, repository: project.repository }}
          changeBinding={() => setChangingBindingOf(bindingKey)}
          detailHost={detail}
          dispatchHost={{
            workflows: snapshot.settings.workflows,
            openMenuShortcut: snapshot.settings.shortcuts.openDispatchMenu,
            lastDispatchPanels,
            locate: host.locatePanel,
            locateShortcut: snapshot.settings.shortcuts.locateDispatchedPanel,
            report: host.report,
            rememberLastDispatchPanel: (command, dispatchPanel) =>
              setLastDispatchPanels(panels => new Map(panels).set(command, dispatchPanel)),
          }}
        />
      );
    return (
      <>
        <SidebarHead title={t('noRepositoryBound')} />
        <UnboundProjectPane key={toDirectoryKey(project)} project={project} />
      </>
    );
  };
  return {
    toggle,
    openBindingPane,
    runIssueShortcut,
    shown: sidebarOpen,
    overlay,
    width: preferences.width,
    detail: {
      shown: sidebarOpen && detailOpen,
      squeeze: sidebarOpen && detailOpen && snapshot?.settings.detailCoexistence === Coexistence.squeeze,
      width,
    },
    button: (
      <button
        className="forge-sidebar-toggle"
        aria-label={label}
        data-hint={toggleShortcut ? `${label} (${formatShortcut(toggleShortcut)})` : label}
        aria-expanded={sidebarOpen}
        disabled={!project}
        onClick={toggle}
      >
        {sidebarOpen ? <SidebarCollapseIcon size={16} /> : <SidebarExpandIcon size={16} />}
      </button>
    ),
    sidebar: sidebarOpen && project && snapshot && (
      <aside
        ref={element}
        tabIndex={-1}
        className={`forge-sidebar ${overlay ? 'overlay' : ''}`}
        aria-label={project.forge.name}
      >
        <div
          className="forge-sidebar-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('resizeForgeSidebar', { forge: project.forge.name })}
          onPointerDown={startResize}
        />
        {renderSidebarContent(project, snapshot)}
      </aside>
    ),
  };
}

const toBindingKey = ({ id, repository }: SidebarProject) =>
  repository ? `${id} ${repository.forge} ${repository.host} ${repository.id}` : undefined;
const toDirectoryKey = ({ id, directory }: SidebarProject) => `${id} ${directory}`;
