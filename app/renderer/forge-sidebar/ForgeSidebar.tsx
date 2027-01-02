import { useLocalization } from '../common/Localization';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { SidebarCollapseIcon, SidebarExpandIcon } from '@primer/octicons-react';
import { formatShortcut } from '#packages/settings/shortcuts';
import type { DesktopAPI } from '#shared/api';
import type { ProjectView } from '#shared/project';
import type { Snapshot } from '#shared/snapshot';
import { Coexistence } from '#packages/settings/domain';
import { Sidebar } from '#packages/sidebars/domain';
import { useSidebarPreferences } from '../common/sidebar-preferences';
import { focusAfterUpdate } from '../common/focus';
import { BindingChangePane, UnboundProjectPane } from './SidebarBinding';
import {
  ForgeListsPane,
  defaultListsView,
  type DetailHost,
  type ForgeListsActions,
  type IssueShortcutAction,
  type ListsView,
} from './ForgeLists';
import { SidebarHead } from './SidebarHead';
import { capturePointer } from '../common/pointer-capture';
import { requireValue } from '../common/required';
import type { ReportNotice } from '../common/Notices';
import { clampRegionWidth, type RegionResizeStarter } from '../common/region-widths';
import './forge-sidebar.css';

interface Host {
  snapshot: Snapshot | undefined;
  project: ProjectView | undefined;
  locatePanel(projectId: string, panelId: string): void;
  startRegionResize: RegionResizeStarter;
  report: ReportNotice;
}

const detailWidth = { initial: 640, min: 420 };

export function useForgeSidebar(host: Host, api: Pick<DesktopAPI, 'saveSidebar' | 'subscribe'> = window.workbench) {
  const { t } = useLocalization();
  const { snapshot, project } = host;
  const { preferences, toggleVisibility, startResize } = useSidebarPreferences({
    sidebar: Sidebar.forgeSidebar,
    snapshot,
    api,
    resizeDirection: -1,
    startRegionResize: host.startRegionResize,
    report: host.report,
  });
  const sidebarElement = useRef<HTMLElement>(null);
  const [changingBindingOf, setChangingBindingOf] = useState<string>();
  const [detailOpenIn, setDetailOpenIn] = useState<string>();
  const [width, setWidth] = useState(detailWidth.initial);
  const [lastDispatchPanelOptionKeysByCommand, setLastDispatchPanelOptionKeysByCommand] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  const listsActions = useRef<ForgeListsActions>(null);
  const [listsViews, setListsViews] = useState<ReadonlyMap<string, ListsView>>(new Map());
  const detailHost: DetailHost = {
    onDetailOpenChange: open => setDetailOpenIn(open ? bindingKey : undefined),
    startResize(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX,
        startWidth = requireValue(event.currentTarget.parentElement, 'the issue detail').getBoundingClientRect().width,
        widest = host.startRegionResize('detail');
      capturePointer(event.currentTarget, event.pointerId, {
        onMove: pointer => setWidth(clampRegionWidth(startWidth - (pointer.clientX - startX), detailWidth.min, widest)),
        onFinish: () => {},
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
        opened = toggleVisibility();
      },
      () => (opening && opened ? sidebarElement.current : null),
    );
    return true;
  }
  function openBindingPane(target: ProjectView) {
    const key = toBindingKey(target);
    focusAfterUpdate(
      () => {
        setChangingBindingOf(key);
        if (!preferences.visible) toggleVisibility();
      },
      () => (key ? null : sidebarElement.current),
    );
  }
  const runIssueShortcut = (action: IssueShortcutAction) =>
    !!sidebarElement.current?.contains(document.activeElement) &&
    (listsActions.current?.runIssueShortcut(action) ?? false);
  const toggleLabel = project
    ? t(preferences.visible ? 'closeForgeSidebar' : 'openForgeSidebar', {
        forge: project.forge.name,
      })
    : t('toggleForgeSidebar');
  const toggleShortcut = snapshot?.settings.shortcuts.toggleForgeSidebar;
  const overlay = snapshot?.settings.sidebarCoexistence === Coexistence.overlay;
  const renderSidebarContent = (project: ProjectView, snapshot: Snapshot) => {
    if (project.repository && changingBindingOf === bindingKey)
      return (
        <>
          <SidebarHead title={project.repository.path} />
          <BindingChangePane
            key={toDirectoryKey(project)}
            project={{ ...project, repository: project.repository }}
            back={() => {
              setChangingBindingOf(undefined);
              requireValue(sidebarElement.current, 'the forge sidebar').focus();
            }}
          />
        </>
      );
    if (project.repository && bindingKey)
      return (
        <ForgeListsPane
          ref={listsActions}
          key={bindingKey}
          view={listsViews.get(bindingKey) ?? defaultListsView}
          rememberView={view => setListsViews(views => new Map(views).set(bindingKey, view))}
          project={{ ...project, repository: project.repository }}
          changeBinding={() => setChangingBindingOf(bindingKey)}
          detailHost={detailHost}
          dispatchHost={{
            settingsByWorkflow: snapshot.settings.workflows,
            openMenuShortcut: snapshot.settings.shortcuts.openDispatchMenu,
            lastDispatchPanelOptionKeysByCommand,
            locatePanel: host.locatePanel,
            locateShortcut: snapshot.settings.shortcuts.locateDispatchedPanel,
            report: host.report,
            rememberLastDispatchPanel: (commandKey, optionKey) =>
              setLastDispatchPanelOptionKeysByCommand(keys => new Map(keys).set(commandKey, optionKey)),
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
        aria-label={toggleLabel}
        data-hint={toggleShortcut ? `${toggleLabel} (${formatShortcut(toggleShortcut)})` : toggleLabel}
        aria-expanded={sidebarOpen}
        disabled={!project}
        onClick={toggle}
      >
        {sidebarOpen ? <SidebarCollapseIcon size={16} /> : <SidebarExpandIcon size={16} />}
      </button>
    ),
    sidebar: sidebarOpen && project && snapshot && (
      <aside
        ref={sidebarElement}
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

const toBindingKey = ({ id, repository }: ProjectView) =>
  repository ? `${id} ${repository.forgeId} ${repository.host} ${repository.id}` : undefined;
const toDirectoryKey = ({ id, directory }: ProjectView) => `${id} ${directory}`;
