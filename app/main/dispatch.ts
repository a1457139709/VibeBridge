import { encodeReference, encodeMessage } from '../packages/localization/messages';
import { isSameRepository, type RepositoryReference } from '../packages/forge/contract';
import {
  canReceiveDispatch,
  dispatchRequestSchema,
  type DispatchablePanel,
  type DispatchLocation,
  type DispatchPanel,
  type DispatchRecordView,
  type DispatchRequest,
} from '../shared/dispatch';
import { buildDispatchInstruction, type InstructionDelivery } from '../shared/dispatch-instruction';
import type { SettingsByWorkflow } from '../shared/settings/workflows';
import { listProjectPanels, type PanelCreation } from '../shared/model';
import type { PanelView, ProjectView } from '../snapshot';
import type { DispatchableType } from '../packages/panel-types/contract';
import type { RunSupervision, PanelLocation } from './runs/run-supervision';
import type { SessionReceiver } from './runs/processing-status';
import type { Database, StoredProject } from '../packages/persistence/main';
import { buildAppendDispatchRecordStatement, readDispatchRecords } from './dispatch-storage';
import { toErrorMessage } from '../packages/kit/caught-error';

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

type ResolvedDispatchPanel =
  | { kind: 'new'; panelType: DispatchableType }
  | { kind: 'existing'; panelType: DispatchableType; panel: DispatchablePanel };

function resolveDispatchPanel(
  dispatchPanel: DispatchPanel,
  projectPanelAccess: ProjectPanelAccess,
): ResolvedDispatchPanel {
  if (dispatchPanel.kind === 'new') return dispatchPanel;
  const panel = projectPanelAccess.findPanel(dispatchPanel.panelId);
  if (!panel) throw new Error(encodeMessage('panelMissing'));
  if (!canReceiveDispatch(panel)) throw new Error(encodeMessage('dispatchPanelUnavailable'));
  return { kind: 'existing', panelType: panel.type, panel };
}

const toBracketedPaste = (text: string) => `\x1b[200~${text}\x1b[201~`;

export interface ProjectPanelAccess {
  findPanel(panelId: string): PanelView | undefined;
  addPanel(panelType: DispatchableType, initialInstruction: string | undefined): Promise<PanelCreation>;
}

type DispatchContent = Omit<DispatchRecord, 'sessionId' | 'dispatchedAt'>;

type UnrecordedDispatch = Omit<DispatchRecord, 'sessionId'>;

const stampDispatchTime = (content: DispatchContent): UnrecordedDispatch => ({
  ...content,
  dispatchedAt: new Date().toISOString(),
});

interface PendingDispatch {
  panelId: string;
  dispatch: UnrecordedDispatch;
}

interface DispatchesDependencies {
  database: Database;
  supervision: RunSupervision;
  changed: () => void;
  report: (message: string) => void;
}

interface DispatchingProject {
  projectId: string;
  repository: RepositoryReference;
  issueUrl: (number: number) => string;
  projectPanelAccess: ProjectPanelAccess;
}

export class Dispatches {
  private pending: PendingDispatch[] = [];
  private records: DispatchRecord[] = [];
  constructor(private dependencies: DispatchesDependencies) {}
  async restoreRecords(projects: StoredProject[]) {
    this.records = await readDispatchRecords(this.dependencies.database, projects);
  }

  attachDispatchRecords(projects: Omit<ProjectView, 'dispatches'>[]): ProjectView[] {
    const where = ({ projectId, panelId }: PanelLocation): DispatchLocation | null => {
      const project = projects.find(project => project.id === projectId);
      const open = project && listProjectPanels(project).some(panel => panel.id === panelId);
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
          view: () => view(record, record.sessionId, this.dependencies.supervision.findPanelLocation(record.sessionId)),
        })),
        ...this.pending.map(({ panelId, dispatch }) => ({
          record: dispatch,
          view: () => view(dispatch, undefined, { projectId: dispatch.projectId, panelId }),
        })),
      ]
        .filter(
          ({ record }) => record.projectId === project.id && isSameRepository(record.repository, project.repository),
        )
        .sort((a, b) => a.record.dispatchedAt.localeCompare(b.record.dispatchedAt))
        .map(({ view }) => view());
    return projects.map(project => ({ ...project, dispatches: views(project) }));
  }

  async dispatch(
    { projectId, repository, issueUrl, projectPanelAccess }: DispatchingProject,
    request: DispatchRequest,
    workflows: SettingsByWorkflow,
  ) {
    const { issue, workflowId, commandId, dispatchPanel, invertMethod } = dispatchRequestSchema.parse(request);
    const resolved = resolveDispatchPanel(dispatchPanel, projectPanelAccess);
    const { panelType } = resolved;
    const availability = buildDispatchInstruction(
      workflows,
      { workflowId, commandId, panelType, panelKind: resolved.kind, invertMethod },
      { url: issueUrl(issue.number) },
    );
    if (availability.kind === 'unavailable') throw new Error(encodeReference(availability.reason));
    const { skill, text, method, delivery } = availability.instruction;
    const content: DispatchContent = { projectId, repository, issue: issue.number, panelType, skill, text };
    const panelId =
      resolved.kind === 'existing'
        ? await this.dispatchToExistingPanel(resolved.panel, content, delivery)
        : await this.dispatchToNewPanel(content, delivery, projectPanelAccess);
    return { method, panelId };
  }

  private async dispatchToNewPanel(
    content: DispatchContent,
    delivery: InstructionDelivery,
    projectPanelAccess: ProjectPanelAccess,
  ) {
    const dispatch = stampDispatchTime(content);
    const { panel, launch } = await projectPanelAccess.addPanel(
      dispatch.panelType,
      delivery === 'launchArgument' ? dispatch.text : undefined,
    );
    if (launch.outcome === 'failed') throw new Error(encodeMessage('launchFailed'));
    if (launch.outcome === 'unconfirmed') this.dependencies.report(launch.reason);
    const runId = launch.run.id;
    const pending: PendingDispatch = { panelId: panel.id, dispatch };
    this.pending.push(pending);
    const dropPending = () => {
      this.pending = this.pending.filter(item => item !== pending);
    };
    if (
      !this.dependencies.supervision.registerFirstSessionCallback(
        runId,
        sessionId => void this.recordDispatch({ ...dispatch, sessionId }, dropPending),
        dropPending,
      )
    )
      dropPending();
    if (delivery === 'pasteOnFirstReady')
      this.dependencies.supervision.registerFirstReadyCallback(
        runId,
        () =>
          void this.dependencies.supervision
            .sendInput(runId, toBracketedPaste(dispatch.text))
            .catch(error => this.dependencies.report(toErrorMessage(error))),
      );
    this.dependencies.changed();
    return panel.id;
  }

  private async dispatchToExistingPanel(
    panel: DispatchablePanel,
    content: DispatchContent,
    delivery: InstructionDelivery,
  ) {
    const run = panel.run;
    let session: string | undefined;
    let onSessionKnown: SessionReceiver = sessionId => {
      session = sessionId;
    };
    if (!this.dependencies.supervision.registerFirstSessionCallback(run.id, sessionId => onSessionKnown(sessionId)))
      throw new Error(encodeMessage('dispatchPanelUnavailable'));
    await this.dependencies.supervision.sendInput(run.id, toBracketedPaste(content.text));
    if (delivery === 'pasteThenEnter') await this.dependencies.supervision.sendInput(run.id, '\r');
    const written = stampDispatchTime(content);
    if (session) await this.recordDispatch({ ...written, sessionId: session });
    else onSessionKnown = sessionId => void this.recordDispatch({ ...written, sessionId });
    return panel.id;
  }

  private async recordDispatch(record: DispatchRecord, onSaveFinished?: () => void) {
    let stored = true;
    try {
      await this.dependencies.database.write([buildAppendDispatchRecordStatement(record)]);
    } catch (error) {
      stored = false;
      this.dependencies.report(toErrorMessage(error));
    }
    onSaveFinished?.();
    if (stored) this.records.push(record);
    this.dependencies.changed();
  }

  discardProjectDispatches(projectId: string) {
    this.records = this.records.filter(record => record.projectId !== projectId);
    this.pending = this.pending.filter(({ dispatch }) => dispatch.projectId !== projectId);
  }
}
