import { envelope, message } from '../shared/messages';
import { sameRepository, type RepositoryReference } from '../shared/forge/forge';
import {
  canReceiveDispatch,
  dispatchRequestSchema,
  type DispatchLocation,
  type DispatchPanelKind,
  type DispatchRecordView,
  type DispatchRequest,
} from '../shared/dispatch';
import {
  commandDispatchMethod,
  commandText,
  workflowCommand,
  type WorkflowId,
  type WorkflowSettings,
} from '../shared/settings/workflows';
import { DispatchMethod, invertedDispatchMethod } from '../shared/dispatch-method';
import { projectPanels, type PanelCreation, type PanelView, type ProjectView } from '../shared/model';
import type { DispatchableType } from '../shared/panel-types';
import { dispatchAvailability } from '../shared/dispatch-availability';
import type { RunSupervision, PanelLocation } from './runs/run-supervision';
import type { SessionReceiver } from './runs/processing-status';
import type { ProjectStore } from './persistence/storage';
import { errorMessage } from '../shared/caught-error';

export interface DispatchRecord {
  projectId: string;
  repository: RepositoryReference;
  issue: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  text: string;
  sessionId: string;
}

function refuseUndeclared(panelType: DispatchableType, panelKind: DispatchPanelKind, method: DispatchMethod) {
  const availability = dispatchAvailability(panelType, panelKind, method);
  if (availability.kind === 'unavailable') throw new Error(envelope(availability.reason));
}

const bracketedPaste = (text: string) => `\x1b[200~${text}\x1b[201~`;

export interface DispatchTargets {
  panel(panelId: string): PanelView | undefined;
  add(panelType: DispatchableType, initialInstruction: string | undefined): Promise<PanelCreation>;
}

type DispatchContent = Omit<DispatchRecord, 'sessionId' | 'dispatchedAt'>;

type UnrecordedDispatch = Omit<DispatchRecord, 'sessionId'>;

const sentNow = (content: DispatchContent): UnrecordedDispatch => ({
  ...content,
  dispatchedAt: new Date().toISOString(),
});

interface PendingDispatch {
  panelId: string;
  dispatch: UnrecordedDispatch;
}

interface DispatchesDependencies {
  store: ProjectStore;
  supervision: RunSupervision;
  changed: () => void;
  report: (message: string) => void;
  issueUrl: (repository: RepositoryReference, number: number) => string;
}

interface DispatchingProject {
  projectId: string;
  repository: RepositoryReference;
  targets: DispatchTargets;
}

export class Dispatches {
  private pending: PendingDispatch[] = [];
  constructor(
    private records: DispatchRecord[],
    private dependencies: DispatchesDependencies,
  ) {}

  withDispatches(projects: Omit<ProjectView, 'dispatches'>[]): ProjectView[] {
    const where = ({ projectId, panelId }: PanelLocation): DispatchLocation | null => {
      const project = projects.find(project => project.id === projectId);
      const open = project && projectPanels(project).some(panel => panel.id === panelId);
      return open ? { projectId, panelId } : null;
    };
    const view = (
      { issue, dispatchedAt, panelType, skill }: UnrecordedDispatch,
      sessionId: string | undefined,
      location: PanelLocation | undefined,
    ): DispatchRecordView => ({
      issueNumber: issue,
      dispatchedAt,
      panelType,
      skill,
      sessionId,
      location: location ? where(location) : null,
    });
    const views = (project: Omit<ProjectView, 'dispatches'>) =>
      [
        ...this.records.map(record => ({
          record,
          view: () => view(record, record.sessionId, this.dependencies.supervision.locate(record.sessionId)),
        })),
        ...this.pending.map(({ panelId, dispatch }) => ({
          record: dispatch,
          view: () => view(dispatch, undefined, { projectId: dispatch.projectId, panelId }),
        })),
      ]
        .filter(
          ({ record }) => record.projectId === project.id && sameRepository(record.repository, project.repository),
        )
        .sort((a, b) => a.record.dispatchedAt.localeCompare(b.record.dispatchedAt))
        .map(({ view }) => view());
    return projects.map(project => ({ ...project, dispatches: views(project) }));
  }

  async dispatch(
    { projectId, repository, targets }: DispatchingProject,
    request: DispatchRequest,
    workflows: Record<WorkflowId, WorkflowSettings>,
  ) {
    const { issue, workflowId, commandId, dispatchPanel, invertMethod: invert } = dispatchRequestSchema.parse(request);
    const found = workflowCommand(workflowId, commandId);
    const settings = found && workflows[found.workflow.id];
    if (!found || !settings?.enabled) throw new Error(message('dispatchCommandUnavailable'));
    const configured = commandDispatchMethod(workflows, workflowId, commandId);
    const method: DispatchMethod = invert ? invertedDispatchMethod(configured) : configured;
    const dispatchContent = (panelType: DispatchableType): DispatchContent => {
      const text = commandText(panelType, found.command, {
        url: this.dependencies.issueUrl(repository, issue.number),
        ...issue,
      });
      return {
        projectId,
        repository,
        issue: issue.number,
        panelType,
        skill: found.command.skill,
        text,
      };
    };
    const panelId =
      dispatchPanel.kind === 'new'
        ? await this.toNewPanel(dispatchContent(dispatchPanel.panelType), method, targets)
        : await this.toPanel(targets.panel(dispatchPanel.panelId), dispatchContent, method);
    return { method, panelId };
  }

  private async toNewPanel(content: DispatchContent, method: DispatchMethod, targets: DispatchTargets) {
    refuseUndeclared(content.panelType, 'new', method);
    const dispatch = sentNow(content);
    const { panel, launch } = await targets.add(
      dispatch.panelType,
      method === DispatchMethod.submit ? dispatch.text : undefined,
    );
    if (launch.outcome === 'failed') throw new Error(message('launchFailed'));
    if (launch.outcome === 'unconfirmed') this.dependencies.report(launch.reason);
    const runId = launch.run.id;
    const pending: PendingDispatch = { panelId: panel.id, dispatch };
    this.pending.push(pending);
    const dropPending = () => {
      this.pending = this.pending.filter(item => item !== pending);
    };
    if (
      !this.dependencies.supervision.awaitFirstSession(
        runId,
        sessionId => void this.append({ ...dispatch, sessionId }, dropPending),
        dropPending,
      )
    )
      dropPending();
    if (method === DispatchMethod.fill)
      this.dependencies.supervision.awaitFirstReady(
        runId,
        () =>
          void this.dependencies.supervision
            .input(runId, bracketedPaste(dispatch.text))
            .catch(error => this.dependencies.report(errorMessage(error))),
      );
    this.dependencies.changed();
    return panel.id;
  }

  private async toPanel(
    panel: PanelView | undefined,
    dispatchContent: (panelType: DispatchableType) => DispatchContent,
    method: DispatchMethod,
  ) {
    if (!panel) throw new Error(message('panelMissing'));
    if (!canReceiveDispatch(panel)) throw new Error(message('dispatchTargetUnavailable'));
    refuseUndeclared(panel.type, 'existing', method);
    const run = panel.run;
    let session: string | undefined;
    let onSessionKnown: SessionReceiver = sessionId => {
      session = sessionId;
    };
    if (!this.dependencies.supervision.awaitFirstSession(run.id, sessionId => onSessionKnown(sessionId)))
      throw new Error(message('dispatchTargetUnavailable'));
    const content = dispatchContent(panel.type);
    await this.dependencies.supervision.input(run.id, bracketedPaste(content.text));
    if (method === DispatchMethod.submit) await this.dependencies.supervision.input(run.id, '\r');
    const written = sentNow(content);
    if (session) await this.append({ ...written, sessionId: session });
    else onSessionKnown = sessionId => void this.append({ ...written, sessionId });
    return panel.id;
  }

  private async append(record: DispatchRecord, onStoreAnswered?: () => void) {
    let stored = true;
    try {
      await this.dependencies.store.appendDispatchRecord(record);
    } catch (error) {
      stored = false;
      this.dependencies.report(errorMessage(error));
    }
    onStoreAnswered?.();
    if (stored) this.records.push(record);
    this.dependencies.changed();
  }

  forget(projectId: string) {
    this.records = this.records.filter(record => record.projectId !== projectId);
    this.pending = this.pending.filter(({ dispatch }) => dispatch.projectId !== projectId);
  }
}
