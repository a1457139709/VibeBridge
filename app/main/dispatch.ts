import { encodeReference, encodeMessage } from '../shared/messages';
import { isSameRepository, type RepositoryReference } from '../shared/forge/forge';
import {
  canReceiveDispatch,
  dispatchRequestSchema,
  type DispatchablePanel,
  type DispatchLocation,
  type DispatchPanel,
  type DispatchRecordView,
  type DispatchRequest,
} from '../shared/dispatch';
import { buildDispatchInstruction } from '../shared/dispatch-instruction';
import { DispatchMethod } from '../shared/dispatch-method';
import type { SettingsByWorkflow } from '../shared/settings/workflows';
import { listProjectPanels, type PanelCreation, type PanelView, type ProjectView } from '../shared/model';
import type { DispatchableType } from '../shared/panel-types';
import type { RunSupervision, PanelLocation } from './runs/run-supervision';
import type { SessionReceiver } from './runs/processing-status';
import type { Database, StoredProject } from './persistence/database';
import { buildAppendDispatchRecordStatement, readDispatchRecords } from './dispatch-storage';
import { toErrorMessage } from '../shared/caught-error';

export interface DispatchRecord {
  projectId: string;
  repository: RepositoryReference;
  issueNumber: number;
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

type DispatchRecordDraft = Omit<DispatchRecord, 'sessionId'>;

const stampDispatchTime = (content: DispatchContent): DispatchRecordDraft => ({
  ...content,
  dispatchedAt: new Date().toISOString(),
});

interface PendingDispatch {
  panelId: string;
  recordDraft: DispatchRecordDraft;
}

interface DispatchesDependencies {
  database: Database;
  supervision: RunSupervision;
  onChanged: () => void;
  reportError: (message: string) => void;
}

interface DispatchingProject {
  projectId: string;
  repository: RepositoryReference;
  issueUrl: (number: number) => string;
  projectPanelAccess: ProjectPanelAccess;
}

export class Dispatches {
  private pendingDispatches: PendingDispatch[] = [];
  private records: DispatchRecord[] = [];
  constructor(private dependencies: DispatchesDependencies) {}
  async restoreRecords(projects: StoredProject[]) {
    this.records = await readDispatchRecords(this.dependencies.database, projects);
  }

  attachDispatchRecords(projects: Omit<ProjectView, 'dispatches'>[]): ProjectView[] {
    const findOpenLocation = ({ projectId, panelId }: PanelLocation): DispatchLocation | null => {
      const project = projects.find(project => project.id === projectId);
      const open = project && listProjectPanels(project).some(panel => panel.id === panelId);
      return open ? { projectId, panelId } : null;
    };
    const toDispatchRecordView = (
      { issueNumber, dispatchedAt, panelType, skill }: DispatchRecordDraft,
      sessionId: string | undefined,
      location: PanelLocation | undefined,
    ): DispatchRecordView => ({
      issueNumber,
      dispatchedAt,
      panelType,
      skill,
      sessionId,
      location: location ? findOpenLocation(location) : null,
    });
    const buildProjectDispatchViews = (project: Omit<ProjectView, 'dispatches'>) =>
      [
        ...this.records.map(record => ({
          record,
          buildView: () =>
            toDispatchRecordView(
              record,
              record.sessionId,
              this.dependencies.supervision.findPanelLocation(record.sessionId),
            ),
        })),
        ...this.pendingDispatches.map(({ panelId, recordDraft }) => ({
          record: recordDraft,
          buildView: () => toDispatchRecordView(recordDraft, undefined, { projectId: recordDraft.projectId, panelId }),
        })),
      ]
        .filter(
          ({ record }) => record.projectId === project.id && isSameRepository(record.repository, project.repository),
        )
        .sort((a, b) => a.record.dispatchedAt.localeCompare(b.record.dispatchedAt))
        .map(({ buildView }) => buildView());
    return projects.map(project => ({ ...project, dispatches: buildProjectDispatchViews(project) }));
  }

  async dispatch(
    { projectId, repository, issueUrl, projectPanelAccess }: DispatchingProject,
    request: DispatchRequest,
    workflows: SettingsByWorkflow,
  ) {
    const { issue, workflowId, commandId, dispatchPanel, invertMethod } = dispatchRequestSchema.parse(request);
    const resolvedPanel = resolveDispatchPanel(dispatchPanel, projectPanelAccess);
    const { panelType } = resolvedPanel;
    const availability = buildDispatchInstruction(
      workflows,
      { workflowId, commandId, panelType, panelKind: resolvedPanel.kind, invertMethod },
      { url: issueUrl(issue.number) },
    );
    if (availability.kind === 'unavailable') throw new Error(encodeReference(availability.reason));
    const { skill, text, method } = availability.instruction;
    const content: DispatchContent = { projectId, repository, issueNumber: issue.number, panelType, skill, text };
    const panelId =
      resolvedPanel.kind === 'existing'
        ? await this.dispatchToExistingPanel(resolvedPanel.panel, content, method)
        : await this.dispatchToNewPanel(content, method, projectPanelAccess);
    return { method, panelId };
  }

  private async dispatchToNewPanel(
    content: DispatchContent,
    method: DispatchMethod,
    projectPanelAccess: ProjectPanelAccess,
  ) {
    const recordDraft = stampDispatchTime(content);
    const { panel, launch } = await projectPanelAccess.addPanel(
      recordDraft.panelType,
      method === DispatchMethod.submit ? recordDraft.text : undefined,
    );
    if (launch.outcome === 'failed') throw new Error(encodeMessage('launchFailed'));
    if (launch.outcome === 'unconfirmed') this.dependencies.reportError(launch.reason);
    const runId = launch.run.id;
    const pendingDispatch: PendingDispatch = { panelId: panel.id, recordDraft };
    this.pendingDispatches.push(pendingDispatch);
    const dropPendingDispatch = () => {
      this.pendingDispatches = this.pendingDispatches.filter(item => item !== pendingDispatch);
    };
    if (
      !this.dependencies.supervision.registerFirstSessionCallback(
        runId,
        sessionId => void this.recordDispatch({ ...recordDraft, sessionId }, dropPendingDispatch),
        dropPendingDispatch,
      )
    )
      dropPendingDispatch();
    if (method === DispatchMethod.fill)
      this.dependencies.supervision.registerFirstReadyCallback(
        runId,
        () =>
          void this.dependencies.supervision
            .sendInput(runId, toBracketedPaste(recordDraft.text))
            .catch(error => this.dependencies.reportError(toErrorMessage(error))),
      );
    this.dependencies.onChanged();
    return panel.id;
  }

  private async dispatchToExistingPanel(panel: DispatchablePanel, content: DispatchContent, method: DispatchMethod) {
    const run = panel.run;
    let knownSessionId: string | undefined;
    let onSessionKnown: SessionReceiver = sessionId => {
      knownSessionId = sessionId;
    };
    if (!this.dependencies.supervision.registerFirstSessionCallback(run.id, sessionId => onSessionKnown(sessionId)))
      throw new Error(encodeMessage('dispatchPanelUnavailable'));
    await this.dependencies.supervision.sendInput(run.id, toBracketedPaste(content.text));
    if (method === DispatchMethod.submit) await this.dependencies.supervision.sendInput(run.id, '\r');
    const recordDraft = stampDispatchTime(content);
    if (knownSessionId) await this.recordDispatch({ ...recordDraft, sessionId: knownSessionId });
    else onSessionKnown = sessionId => void this.recordDispatch({ ...recordDraft, sessionId });
    return panel.id;
  }

  private async recordDispatch(record: DispatchRecord, onSaveFinished?: () => void) {
    let stored = true;
    try {
      await this.dependencies.database.write([buildAppendDispatchRecordStatement(record)]);
    } catch (error) {
      stored = false;
      this.dependencies.reportError(toErrorMessage(error));
    }
    onSaveFinished?.();
    if (stored) this.records.push(record);
    this.dependencies.onChanged();
  }

  discardProjectDispatches(projectId: string) {
    this.records = this.records.filter(record => record.projectId !== projectId);
    this.pendingDispatches = this.pendingDispatches.filter(({ recordDraft }) => recordDraft.projectId !== projectId);
  }
}
