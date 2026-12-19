import { useState } from 'react';
import { flushSync } from 'react-dom';
import { RunState } from '../../packages/terminal/contract';
import type { ProjectView, Snapshot } from '../../snapshot';
import { createLocalization, Language } from '../../packages/localization/localization';
import type { ReportNotice } from '../../packages/ui/notices';
import { focusTerminal, terminalHasFocus } from './terminals';
import { toErrorMessage } from '../../packages/kit/caught-error';
import { awaitAnimationEnd } from '../common/animation-outcome';
import { formatSessionTitle } from './panel-title';
import { stepRing } from './panel-ring';

interface View {
  selected?: string | undefined;
  maximized?: string | undefined;
  expanded?: string | undefined;
  lastExpanded?: string | undefined;
}
interface Host {
  snapshot: Snapshot | undefined;
  activateProject(projectId: string): Promise<void>;
  showWorkbench(): void;
  report: ReportNotice;
}
interface Views {
  view(projectId: string): View;
  changeView(projectId: string, change: (view: View) => View): void;
}
interface Navigation extends Views {
  activateProject(projectId: string): Promise<void>;
  showWorkbench(): void;
  report: ReportNotice;
}
interface LocateOperation {
  projectId: string;
  panelId: string | undefined;
  runId: string | undefined;
  stage: 'outgoing' | 'activating' | 'presenting' | 'entering';
  departure: FullAreaDeparture;
  animated: boolean;
  animationDone: boolean;
  focusSettled: boolean;
  report: ReportNotice;
}

type ViewAction = 'select' | 'focus' | 'toggleMaximize' | 'expand' | 'collapse';
interface LocateTarget {
  projectId: string;
  panelId?: string | undefined;
  runId?: string | undefined;
}
interface PanelViewAction {
  panelId: string;
  action: ViewAction;
}

const isEphemeral = (project: ProjectView | undefined, id?: string) =>
  !!project?.ephemeralPanels.some(panel => panel.id === id);
const isResident = (project: ProjectView | undefined, id?: string) =>
  !!project?.residentPanels.some(panel => panel.id === id);
const findFullAreaPanelId = (view: View) => view.expanded ?? view.maximized;
export const findInputPanelId = (view: View) => findFullAreaPanelId(view) ?? view.selected;
export type FullAreaDeparture = 'stay' | 'fade' | 'intoCard';
export type TrayCardFlight = 'landed' | 'inFlight' | 'notFlown';
export type FlyIntoTrayCard = (
  canvas: HTMLElement,
  panelId: string,
  stillWanted: () => boolean,
) => Promise<TrayCardFlight>;
export function chooseFullAreaDeparture(
  source: { projectId: string | undefined; view: View },
  target: { projectId: string; panelId: string | undefined; ephemeral: boolean },
): FullAreaDeparture {
  const leaving = findFullAreaPanelId(source.view);
  if (!target.panelId || !leaving || (source.projectId === target.projectId && leaving === target.panelId))
    return 'stay';
  return source.projectId === target.projectId && source.view.expanded && !target.ephemeral ? 'intoCard' : 'fade';
}
function pruneView(project: ProjectView | undefined, view?: View): View {
  return {
    selected: isResident(project, view?.selected) ? view?.selected : project?.residentPanels[0]?.id,
    maximized: isResident(project, view?.maximized) ? view?.maximized : undefined,
    expanded: isEphemeral(project, view?.expanded) ? view?.expanded : undefined,
    lastExpanded: isEphemeral(project, view?.lastExpanded) ? view?.lastExpanded : undefined,
  };
}
const isSameView = (a: View, b: View) =>
  a.selected === b.selected &&
  a.maximized === b.maximized &&
  a.expanded === b.expanded &&
  a.lastExpanded === b.lastExpanded;
const expandView = (view: View, panelId: string): View => ({ ...view, expanded: panelId, lastExpanded: panelId });

type ViewChange = (previous: View, panelId: string) => View | undefined;
const ignored: ViewChange = () => undefined;
const selectResident: ViewChange = (previous, panelId) => ({ ...previous, selected: panelId });
const viewAfter: Record<ViewAction, { ephemeral: ViewChange; resident: ViewChange }> = {
  select: { ephemeral: previous => previous, resident: selectResident },
  focus: { ephemeral: previous => previous, resident: selectResident },
  toggleMaximize: {
    ephemeral: ignored,
    resident: (previous, panelId) =>
      previous.expanded
        ? undefined
        : { ...previous, selected: panelId, maximized: previous.maximized === panelId ? undefined : panelId },
  },
  expand: { ephemeral: expandView, resident: ignored },
  collapse: {
    ephemeral: (previous, panelId) =>
      previous.expanded === panelId ? { ...previous, expanded: undefined } : undefined,
    resident: ignored,
  },
};

function pruneViews(views: Record<string, View>, snapshot: Snapshot) {
  let changed = false;
  const valid: Record<string, View> = {};
  for (const [id, saved] of Object.entries(views)) {
    const project = snapshot.projects.find(item => item.id === id);
    if (!project) {
      changed = true;
      continue;
    }
    valid[id] = pruneView(project, saved);
    if (!isSameView(saved, valid[id])) changed = true;
  }
  return changed ? valid : views;
}

const readInputPanelId = (canvas: HTMLElement) =>
  canvas.querySelector<HTMLElement>('[data-input-panel]')?.dataset.panelId;

function createLocator(showLocating: (locating: boolean) => void) {
  let snapshot: Snapshot | undefined;
  let current: LocateOperation | undefined;
  let canvas: HTMLElement | undefined;
  let flyIntoTrayCard: FlyIntoTrayCard | undefined;
  let animation: Animation | undefined;
  let animatedElement: HTMLElement | undefined;
  let frame: number | undefined;
  let suspended = false;
  let focusProjectId: string | undefined;
  let focusedKey: string | undefined;
  let focusing = false;
  let focusBlocked = false;
  const project = (id?: string | null) => snapshot?.projects.find(item => item.id === id);
  const panel = (projectId: string, panelId?: string) => {
    const item = project(projectId);
    return (
      item?.residentPanels.find(panel => panel.id === panelId) ??
      item?.ephemeralPanels.find(panel => panel.id === panelId)
    );
  };
  const runningId = (projectId: string, panelId?: string) => {
    const run = panel(projectId, panelId)?.run;
    return run?.state === RunState.running ? run.id : undefined;
  };
  const focusKey = (projectId: string, panelId?: string) =>
    JSON.stringify([projectId, panelId, runningId(projectId, panelId)]);
  function cancel() {
    current = undefined;
    animation?.cancel();
    animation = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    showLocating(false);
  }
  function targetExists(projectId: string, panelId?: string, runId?: string) {
    return (
      !!project(projectId) &&
      (!panelId || !!panel(projectId, panelId)) &&
      (!runId || runningId(projectId, panelId) === runId)
    );
  }
  function blurCanvas() {
    if (document.activeElement instanceof HTMLElement && canvas?.contains(document.activeElement))
      document.activeElement.blur();
  }
  function rejectTarget() {
    cancel();
    focusBlocked = true;
    focusedKey = undefined;
    blurCanvas();
  }
  function claimFocus(projectId: string) {
    cancel();
    focusProjectId = projectId;
    focusBlocked = false;
  }
  function schedule() {
    if (!suspended && frame === undefined) frame = requestAnimationFrame(advanceLocate);
  }
  function usableCanvas() {
    if (
      suspended ||
      !canvas ||
      !canvas.isConnected ||
      !canvas.checkVisibility() ||
      canvas.dataset.projectId !== snapshot?.activeProjectId
    )
      return;
    return canvas;
  }
  function focusPanelTerminal(projectId: string, panelId?: string) {
    const runId = runningId(projectId, panelId);
    focusing = true;
    try {
      if (runId) return focusTerminal(runId);
      blurCanvas();
      return true;
    } finally {
      focusing = false;
    }
  }
  function focusInputPanel(projectId: string) {
    if (canvas?.dataset.projectId !== projectId) return;
    const inputPanelId = readInputPanelId(canvas);
    if (focusPanelTerminal(projectId, inputPanelId)) focusedKey = focusKey(projectId, inputPanelId);
  }
  async function animate(element: HTMLElement, entering: boolean) {
    if (!element.animate) return false;
    const frames = [
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'scale(.96)', opacity: 0.3 },
    ];
    const own = element.animate(entering ? frames.reverse() : frames, {
      duration: 100,
      easing: 'ease-in-out',
      fill: 'both',
    });
    animation = own;
    animatedElement = element;
    try {
      return (await awaitAnimationEnd(own)) === 'finished';
    } finally {
      own.cancel();
      if (animation === own) animation = undefined;
    }
  }
  async function leaveFullArea(operation: LocateOperation, source: HTMLElement, expanded: string | undefined) {
    if (operation.departure !== 'intoCard') return animate(source, false);
    if (!expanded || !flyIntoTrayCard) return false;
    return (await flyIntoTrayCard(source, expanded, () => current === operation)) !== 'notFlown';
  }
  function complete(operation: LocateOperation) {
    if (
      current !== operation ||
      !operation.focusSettled ||
      !operation.animationDone ||
      usableCanvas()?.dataset.projectId !== operation.projectId
    )
      return;
    if (operation.departure !== 'stay' && !operation.animated) {
      const target = panel(operation.projectId, operation.panelId);
      if (target) {
        const { t } = createLocalization(snapshot?.settings.language ?? Language.en);
        operation.report(t('locatedPanel', { title: formatSessionTitle(t, target) }), 'success');
      }
    }
    current = undefined;
    showLocating(false);
  }
  function advanceLocate() {
    frame = undefined;
    const area = usableCanvas();
    const projectId = area?.dataset.projectId;
    if (focusBlocked || !area || !projectId || projectId !== focusProjectId) return;
    const operation = current;
    if (
      operation &&
      (operation.projectId !== projectId || operation.stage === 'outgoing' || operation.stage === 'activating')
    )
      return;
    const active = document.activeElement;
    if (
      !operation &&
      focusedKey !== undefined &&
      active !== document.body &&
      active !== document.documentElement &&
      !terminalHasFocus()
    )
      return;
    const inputPanelId = readInputPanelId(area);
    const key = focusKey(projectId, inputPanelId);
    if (focusedKey !== key || (operation && !operation.focusSettled)) {
      if (focusPanelTerminal(projectId, inputPanelId)) {
        focusedKey = key;
        if (operation) operation.focusSettled = true;
      } else schedule();
    }
    if (!operation) return;
    if (operation.stage === 'presenting') {
      operation.stage = 'entering';
      if (operation.animated && operation.departure === 'fade') {
        void animate(area, true).then(
          animated => {
            if (current !== operation) return;
            operation.animated = animated;
            operation.animationDone = true;
            complete(operation);
          },
          error => {
            if (current !== operation) return;
            cancel();
            operation.report(toErrorMessage(error));
          },
        );
      } else operation.animationDone = true;
    }
    complete(operation);
  }
  async function locateTarget(navigation: Navigation, { projectId, panelId, runId }: LocateTarget) {
    const target = project(projectId);
    if (!target || !targetExists(projectId, panelId, runId)) {
      rejectTarget();
      return;
    }
    const sourceProject = project(snapshot?.activeProjectId);
    const sourceView = sourceProject ? navigation.view(sourceProject.id) : {};
    const departure = chooseFullAreaDeparture(
      { projectId: sourceProject?.id, view: sourceView },
      { projectId, panelId, ephemeral: isEphemeral(target, panelId) },
    );
    claimFocus(projectId);
    focusedKey = undefined;
    const operation: LocateOperation = {
      projectId,
      panelId: panelId ?? findInputPanelId(navigation.view(projectId)),
      runId,
      stage: 'outgoing',
      departure,
      animated: departure !== 'stay' && !matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDone: false,
      focusSettled: false,
      report: navigation.report,
    };
    current = operation;
    showLocating(true);
    try {
      const source = usableCanvas();
      if (operation.animated)
        operation.animated = source ? await leaveFullArea(operation, source, sourceView.expanded) : false;
      if (current !== operation) return;
      if (panelId && isEphemeral(target, panelId)) navigation.changeView(projectId, view => expandView(view, panelId));
      else if (panelId)
        navigation.changeView(projectId, view => ({
          ...view,
          selected: panelId,
          maximized: isResident(sourceProject, sourceView.maximized) ? panelId : undefined,
          expanded: undefined,
        }));
      suspended = false;
      navigation.showWorkbench();
      operation.stage = 'activating';
      await navigation.activateProject(projectId);
      if (current !== operation) return;
      operation.stage = 'presenting';
      schedule();
    } catch (error) {
      if (current === operation) {
        cancel();
        navigation.report(toErrorMessage(error));
      }
    }
  }
  function applyPanelAction(views: Views, projectId: string, { panelId, action }: PanelViewAction) {
    const target = project(projectId);
    let placement: keyof (typeof viewAfter)[ViewAction] | undefined;
    if (isEphemeral(target, panelId)) placement = 'ephemeral';
    else if (isResident(target, panelId)) placement = 'resident';
    if (suspended || snapshot?.activeProjectId !== projectId || !placement) return;
    const previous = views.view(projectId);
    const next = viewAfter[action][placement](previous, panelId);
    if (!next) return;
    claimFocus(projectId);
    if (action !== 'select' || findInputPanelId(previous) !== panelId) focusedKey = undefined;
    if (action === 'select') views.changeView(projectId, () => next);
    else {
      flushSync(() => views.changeView(projectId, () => next));
      focusInputPanel(projectId);
    }
    schedule();
    return true;
  }
  return {
    applySnapshot(next: Snapshot) {
      snapshot = next;
      if (current && !targetExists(current.projectId, current.panelId, current.runId)) rejectTarget();
      if (!project(focusProjectId)) focusProjectId = next.activeProjectId ?? undefined;
      schedule();
    },
    locateTarget,
    leaveWorkbench(changePage: () => void) {
      cancel();
      suspended = true;
      focusedKey = undefined;
      changePage();
    },
    returnToWorkbench(changePage: () => void) {
      changePage();
      if (!suspended) return;
      suspended = false;
      if (!current) focusProjectId = snapshot?.activeProjectId ?? undefined;
      schedule();
    },
    connectCanvas(element: HTMLElement, fly: FlyIntoTrayCard) {
      canvas = element;
      flyIntoTrayCard = fly;
      schedule();
      return () => {
        if (canvas !== element) return;
        if (animatedElement === element) animation?.cancel();
        canvas = undefined;
        flyIntoTrayCard = undefined;
        focusedKey = undefined;
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
      };
    },
    applyPanelAction,
    selectFocusedPanel(views: Views, projectId: string, panelId: string) {
      if (!focusing && applyPanelAction(views, projectId, { panelId, action: 'select' }))
        focusedKey = focusKey(projectId, panelId);
    },
    collapse(views: Views, projectId: string) {
      const expanded = views.view(projectId).expanded;
      if (expanded) applyPanelAction(views, projectId, { panelId: expanded, action: 'collapse' });
    },
    restoreExpanded(views: Views, projectId: string, panelId: string) {
      if (suspended || snapshot?.activeProjectId !== projectId || !isEphemeral(project(projectId), panelId)) return;
      let expanded = false;
      flushSync(() =>
        views.changeView(projectId, view => {
          if (view.expanded) return view;
          expanded = true;
          return expandView(view, panelId);
        }),
      );
      if (!expanded) return;
      claimFocus(projectId);
      focusedKey = undefined;
      focusInputPanel(projectId);
      schedule();
    },
    expandAddedPanel(views: Views, projectId: string, panelId: string) {
      if (suspended || snapshot?.activeProjectId !== projectId) return;
      claimFocus(projectId);
      focusedKey = undefined;
      views.changeView(projectId, view => expandView(view, panelId));
      schedule();
    },
  };
}

const workspaceConnection = Symbol('workspaceConnection');

export function usePanelLocation(host: Host) {
  const [views, setViews] = useState<Record<string, View>>({});
  const [locating, setLocating] = useState(false);
  const [locator] = useState(() => createLocator(setLocating));
  const project = (id: string) => host.snapshot?.projects.find(item => item.id === id);
  const viewsOf: Views = {
    view: projectId => pruneView(project(projectId), views[projectId]),
    changeView(projectId, change) {
      setViews(previous => {
        const before = pruneView(project(projectId), previous[projectId]);
        const next = change(before);
        return isSameView(before, next) ? previous : { ...previous, [projectId]: next };
      });
    },
  };
  const navigation: Navigation = {
    ...viewsOf,
    activateProject: host.activateProject,
    showWorkbench: host.showWorkbench,
    report: host.report,
  };
  return {
    view: viewsOf.view,
    locating,
    applySnapshot(snapshot: Snapshot) {
      setViews(previous => pruneViews(previous, snapshot));
      locator.applySnapshot(snapshot);
    },
    openProject: (id: string) => {
      void locator.locateTarget(navigation, { projectId: id });
    },
    locatePanel: (projectId: string, panelId: string, runId?: string) => {
      void locator.locateTarget(navigation, { projectId, panelId, runId });
    },
    leaveWorkbench: locator.leaveWorkbench,
    returnToWorkbench: locator.returnToWorkbench,
    [workspaceConnection]: { locator, views: viewsOf },
  };
}
export type PanelLocation = ReturnType<typeof usePanelLocation>;

export function useWorkspacePanelLocation(location: PanelLocation, project: ProjectView, order: string[]) {
  const view = location.view(project.id);
  const { locator, views } = location[workspaceConnection];
  return {
    ...view,
    connectCanvas: locator.connectCanvas,
    selectPanel: (panelId: string) => locator.applyPanelAction(views, project.id, { panelId, action: 'select' }),
    focusPanel: (panelId: string) => locator.applyPanelAction(views, project.id, { panelId, action: 'focus' }),
    selectFocusedPanel: (panelId: string) => locator.selectFocusedPanel(views, project.id, panelId),
    toggleMaximize: (panelId: string) =>
      locator.applyPanelAction(views, project.id, { panelId, action: 'toggleMaximize' }),
    expand: (panelId: string) => locator.applyPanelAction(views, project.id, { panelId, action: 'expand' }),
    collapse: () => locator.collapse(views, project.id),
    restoreExpanded: (panelId: string) => locator.restoreExpanded(views, project.id, panelId),
    expandAddedPanel: (panelId: string) => locator.expandAddedPanel(views, project.id, panelId),
    locateAdjacentPanel(offset: -1 | 1) {
      const step = stepRing(
        {
          residentPanelIds: order,
          ephemeralPanelIds: project.ephemeralPanels.map(panel => panel.id),
          current: view.expanded ?? view.selected,
        },
        offset,
      );
      if (step?.kind === 'expand')
        locator.applyPanelAction(views, project.id, { panelId: step.panelId, action: 'expand' });
      if (step?.kind === 'locate') location.locatePanel(project.id, step.panelId);
      return !!step;
    },
  };
}
