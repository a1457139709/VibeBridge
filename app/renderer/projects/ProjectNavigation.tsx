import { useLocalization } from '../common/Localization';
import { useState } from 'react';
import type { DesktopAPI } from '#shared/api';
import { listProjectPanels, type PanelView } from '#packages/panels/domain';
import type { ProjectView } from '#shared/project';
import type { Snapshot } from '#shared/snapshot';
import { Sidebar } from '#packages/sidebars/domain';
import { attentionStateSchema } from '#packages/agent-status/processing-state';
import { panelTypeIcons } from '../common/panel-type-icons';
import type { PanelLocation } from '../panels/panel-location';
import { findInputPanelId } from '../panels/workspace-view';
import { formatSessionTitle } from '../panels/panel-title';
import { useSidebarPreferences } from '../common/sidebar-preferences';
import type { RegionResizeStarter } from '../common/region-widths';
import { ProjectNavigationItem } from './ProjectManagement';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const formatProjectInitial = (name: string) =>
  graphemeSegmenter.segment(name)[Symbol.iterator]().next().value?.segment.toUpperCase() ?? '';

interface Host {
  snapshot: Snapshot | undefined;
  page: 'workbench' | 'setup' | 'settings';
  view: PanelLocation['resolveView'];
  openProject(id: string): void;
  openBindingPane(project: ProjectView): void;
  locatePanel(projectId: string, panelId: string): void;
  openSetup(): void;
  toggleSettings(): void;
  startRegionResize: RegionResizeStarter;
  report(message: string): void;
}

export function useProjectNavigation(
  host: Host,
  api: Pick<DesktopAPI, 'saveSidebar' | 'subscribe'> = window.workbench,
) {
  const { t } = useLocalization();
  const { snapshot, page } = host;
  const { preferences, toggleVisibility, startResize } = useSidebarPreferences({
    sidebar: Sidebar.navigation,
    snapshot,
    api,
    resizeDirection: 1,
    startRegionResize: host.startRegionResize,
    report: host.report,
  });
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [expandedEphemeralGroups, setExpandedEphemeralGroups] = useState<Record<string, boolean>>({});
  const activeProjectId = snapshot?.activeProjectId;
  if (activeProjectId && expandedProjects[activeProjectId] === undefined)
    setExpandedProjects({ ...expandedProjects, [activeProjectId]: true });
  const collapsed = !preferences.visible;
  return {
    width: collapsed ? 0 : preferences.width,
    toggleButton: (
      <button
        aria-label={collapsed ? t('expandNavigation') : t('collapseNavigation')}
        aria-expanded={!collapsed}
        disabled={!snapshot}
        onClick={toggleVisibility}
      >
        ☷
      </button>
    ),
    sidebar: (
      <nav className={`navigation ${collapsed ? 'collapsed' : ''}`} aria-label={t('projectNavigation')}>
        <div className="navigation-projects">
          <div className="nav-heading">{t('projects')}</div>
          {snapshot?.projects.map(project => {
            const expanded = expandedProjects[project.id] ?? snapshot.activeProjectId === project.id;
            const active = page === 'workbench' && snapshot.activeProjectId === project.id;
            const currentPanelId = active ? findInputPanelId(host.view(project.id)) : undefined;
            const panelCount = listProjectPanels(project).length;
            return (
              <section key={project.id} className="project-group" data-project-id={project.id}>
                <ProjectNavigationItem
                  project={project}
                  openProject={host.openProject}
                  openBindingPane={host.openBindingPane}
                >
                  <button
                    className="project-disclosure"
                    aria-label={t(expanded ? 'collapseProject' : 'expandProject', { name: project.name })}
                    aria-expanded={expanded}
                    onClick={() => setExpandedProjects(previous => ({ ...previous, [project.id]: !expanded }))}
                  >
                    {expanded ? '⌄' : '›'}
                  </button>
                  <button
                    data-hint={t('projectPanelCount', {
                      name: project.name,
                      panels: t('panelCount', { count: panelCount }),
                    })}
                    aria-label={project.name}
                    aria-current={active ? 'page' : undefined}
                    className={`project-link ${active ? 'selected' : ''}`}
                    onClick={() => host.openProject(project.id)}
                  >
                    <span className="project-initial" aria-hidden="true">
                      {formatProjectInitial(project.name)}
                    </span>
                    <span className="project-name">{project.name}</span>
                    <small>{panelCount}</small>
                  </button>
                </ProjectNavigationItem>
                {expanded && !!project.residentPanels.length && (
                  <div className="project-panels" aria-label={t('projectPanels', { name: project.name })}>
                    {project.residentPanels.map(panel => (
                      <PanelLink
                        key={panel.id}
                        panel={panel}
                        current={currentPanelId === panel.id}
                        locatePanel={() => host.locatePanel(project.id, panel.id)}
                      />
                    ))}
                  </div>
                )}
                {expanded && !!project.ephemeralPanels.length && (
                  <EphemeralGroup
                    project={project}
                    currentPanelId={currentPanelId}
                    expanded={!!expandedEphemeralGroups[project.id]}
                    toggleExpanded={() =>
                      setExpandedEphemeralGroups(previous => ({ ...previous, [project.id]: !previous[project.id] }))
                    }
                    locatePanel={panelId => host.locatePanel(project.id, panelId)}
                  />
                )}
              </section>
            );
          })}
          <button
            className={`add-project ${page === 'setup' ? 'selected' : ''}`}
            aria-label={t('addProject')}
            aria-current={page === 'setup' ? 'page' : undefined}
            onClick={host.openSetup}
          >
            <span>＋</span>
            {t('addProject')}
          </button>
        </div>
        <div className="nav-footer">
          <span>{t('localWorkbench')}</span>
          <button
            className={`settings-entry ${page === 'settings' ? 'selected' : ''}`}
            aria-label={t('settings')}
            aria-current={page === 'settings' ? 'page' : undefined}
            disabled={!snapshot}
            onClick={host.toggleSettings}
          >
            ⚙
          </button>
        </div>
        <div
          className="navigation-resize"
          role="separator"
          aria-label={t('resizeNavigation')}
          aria-orientation="vertical"
          onPointerDown={startResize}
        />
      </nav>
    ),
  };
}

function PanelLink({ panel, current, locatePanel }: { panel: PanelView; current: boolean; locatePanel(): void }) {
  const { t } = useLocalization();
  const title = formatSessionTitle(t, panel);
  const { status } = panel;
  const label = status ? t('panelStateTitle', { state: t(status), title }) : title;
  return (
    <button
      data-locate-panel-id={panel.id}
      data-hint={label}
      aria-label={label}
      aria-current={current ? 'true' : undefined}
      className={`panel-link ${panel.type} ${current ? 'selected' : ''}`}
      onClick={locatePanel}
    >
      <span className="agent-symbols">
        <ProcessingStatusIcon state={status} />
        <span className="agent-mark" aria-hidden="true">
          {panelTypeIcons[panel.type]}
        </span>
      </span>
      <span className="session-title">{title}</span>
    </button>
  );
}

function EphemeralGroup({
  project,
  currentPanelId,
  expanded,
  toggleExpanded,
  locatePanel,
}: {
  project: ProjectView;
  currentPanelId: string | undefined;
  expanded: boolean;
  toggleExpanded(): void;
  locatePanel(panelId: string): void;
}) {
  const { t } = useLocalization();
  const attentionStates = attentionStateSchema.options.filter(state =>
    project.ephemeralPanels.some(panel => panel.status === state),
  );
  const heading = t('ephemeralGroup', { count: project.ephemeralPanels.length });
  const label =
    !expanded && attentionStates.length
      ? t('ephemeralGroupAttention', { group: heading, states: attentionStates.map(state => t(state)) })
      : heading;
  return (
    <div className="ephemeral-group">
      <button
        className="ephemeral-toggle"
        aria-expanded={expanded}
        aria-label={label}
        data-hint={label}
        onClick={toggleExpanded}
      >
        <span className="ephemeral-disclosure" aria-hidden="true">
          {expanded ? '⌄' : '›'}
        </span>
        <span className="ephemeral-heading">{heading}</span>
        {!expanded && (
          <span className="ephemeral-attention">
            {attentionStates.map(state => (
              <ProcessingStatusIcon key={state} state={state} />
            ))}
          </span>
        )}
      </button>
      {expanded && (
        <div className="project-panels" role="group" aria-label={t('ephemeralPanels', { name: project.name })}>
          {project.ephemeralPanels.map(panel => (
            <PanelLink
              key={panel.id}
              panel={panel}
              current={currentPanelId === panel.id}
              locatePanel={() => locatePanel(panel.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
