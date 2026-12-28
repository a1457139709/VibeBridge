import { encodeReference, encodeMessage } from '#shared/messages';
import { isSameRepository, type RepositoryReference } from '#packages/forge/domain';
import {
  canReceiveDispatch,
  dispatchRequestSchema,
  type DispatchablePanel,
  type DispatchPanel,
  type DispatchRequest,
} from '#shared/dispatch/dispatch-request';
import type { DispatchLocation, DispatchRecordView } from '#shared/dispatch/dispatch-record';
import { buildDispatchAvailability } from '#shared/dispatch/dispatch-instruction';
import { DispatchMethod } from '#shared/dispatch/dispatch-method';
import type { SettingsByWorkflow } from '#shared/dispatch/workflows';
import type { PanelCreation, PanelView } from '#shared/model';
import type { DispatchableType } from '#shared/dispatch/dispatch-declarations';
import type { Database } from '#packages/persistence/index';
import type { StoredProject } from '../projects/project-data';
import { buildAppendDispatchRecordStatement, readDispatchRecords, type DispatchRecord } from './dispatch-storage';
import { toErrorMessage } from '#shared/caught-error';

type ResolvedDispatchPanel =
  | { kind: 'new'; panelType: DispatchableType }
  | { kind: 'existing'; panelType: DispatchableType; panel: DispatchablePanel };

const toBracketedPaste = (text: string) => `\x1b[200~${text}\x1b[201~`;

export interface RunAccess {
  findPanelLocation(sessionId: string): DispatchLocation | undefined;
  sendInput(runId: string, input: string): Promise<void>;
  registerFirstSessionCallback(
    runId: string,
    onFirstSession: (sessionId: string) => void,
    onReleased?: () => void,
  ): boolean;
  sendInputOnFirstReady(
    runId: string,
    input: string,
  ): { kind: 'refused' } | { kind: 'accepted'; completionPromise: Promise<void> };
}

export interface ProjectPanelAccess {
  findPanel(projectId: string, panelId: string): PanelView | undefined;
  addPanel(
    projectId: string,
    panelType: DispatchableType,
    initialInstruction: string | undefined,
  ): Promise<PanelCreation>;
  isPanelOpen(panelId: string): boolean;
}

export interface DispatchRepository {
  repository: RepositoryReference;
  buildIssueUrl: (issueNumber: number) => string;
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
  runs: RunAccess;
  projectPanels: ProjectPanelAccess;
  findRepository: (projectId: string) => DispatchRepository | null;
  readWorkflowSettings: () => SettingsByWorkflow;
  onChanged: () => void;
  reportError: (message: string) => void;
}

export class Dispatches {
  private pendingDispatches: PendingDispatch[] = [];
  private records: DispatchRecord[] = [];
  constructor(private dependencies: DispatchesDependencies) {}
  async restoreRecords(projects: StoredProject[]) {
    this.records = await readDispatchRecords(this.dependencies.database, projects);
  }

  buildDispatchRecordViews(projectId: string): DispatchRecordView[] {
    const repository = this.dependencies.findRepository(projectId)?.repository;
    if (!repository) return [];
    const isShown = (record: DispatchRecordDraft) =>
      record.projectId === projectId && isSameRepository(record.repository, repository);
    const recordViews = this.records
      .filter(isShown)
      .map(record =>
        this.toDispatchRecordView(record, record.sessionId, this.dependencies.runs.findPanelLocation(record.sessionId)),
      );
    const pendingViews = this.pendingDispatches
      .filter(({ recordDraft }) => isShown(recordDraft))
      .map(({ panelId, recordDraft }) => this.toDispatchRecordView(recordDraft, undefined, { projectId, panelId }));
    return [...recordViews, ...pendingViews].sort((a, b) => a.dispatchedAt.localeCompare(b.dispatchedAt));
  }

  private toDispatchRecordView(
    { issueNumber, dispatchedAt, panelType, skill }: DispatchRecordDraft,
    sessionId: string | undefined,
    location: DispatchLocation | undefined,
  ): DispatchRecordView {
    const isOpen = !!location && this.dependencies.projectPanels.isPanelOpen(location.panelId);
    return { issueNumber, dispatchedAt, panelType, skill, sessionId, location: isOpen ? location : null };
  }

  private resolveDispatchPanel(projectId: string, dispatchPanel: DispatchPanel): ResolvedDispatchPanel {
    if (dispatchPanel.kind === 'new') return dispatchPanel;
    const panel = this.dependencies.projectPanels.findPanel(projectId, dispatchPanel.panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    if (!canReceiveDispatch(panel)) throw new Error(encodeMessage('dispatchPanelUnavailable'));
    return { kind: 'existing', panelType: panel.type, panel };
  }

  async dispatchIssue(projectId: string, request: DispatchRequest) {
    const dispatchRepository = this.dependencies.findRepository(projectId);
    if (!dispatchRepository) throw new Error(encodeMessage('noRepositoryBound'));
    const { repository, buildIssueUrl } = dispatchRepository;
    const { issue, workflowId, commandId, dispatchPanel, invertMethod } = dispatchRequestSchema.parse(request);
    const resolvedPanel = this.resolveDispatchPanel(projectId, dispatchPanel);
    const { panelType } = resolvedPanel;
    const availability = buildDispatchAvailability(
      this.dependencies.readWorkflowSettings(),
      { workflowId, commandId, panelType, panelKind: resolvedPanel.kind, invertMethod },
      { url: buildIssueUrl(issue.number) },
    );
    if (availability.kind === 'unavailable') throw new Error(encodeReference(availability.reason));
    const { skill, text, method } = availability.instruction;
    const content: DispatchContent = { projectId, repository, issueNumber: issue.number, panelType, skill, text };
    const panelId =
      resolvedPanel.kind === 'existing'
        ? await this.dispatchToExistingPanel(resolvedPanel.panel, content, method)
        : await this.dispatchToNewPanel(content, method);
    return { method, panelId };
  }

  private async dispatchToNewPanel(content: DispatchContent, method: DispatchMethod) {
    const recordDraft = stampDispatchTime(content);
    const { panel, launch } = await this.dependencies.projectPanels.addPanel(
      recordDraft.projectId,
      recordDraft.panelType,
      method === DispatchMethod.submit ? recordDraft.text : undefined,
    );
    if (launch.outcome === 'failed') throw new Error(encodeMessage('launchFailed'));
    if (launch.outcome === 'unconfirmed') this.dependencies.reportError(launch.reason);
    const runId = launch.run.id;
    if (method === DispatchMethod.fill) this.fillOnFirstReady(runId, recordDraft.text);
    const pendingDispatch: PendingDispatch = { panelId: panel.id, recordDraft };
    this.pendingDispatches.push(pendingDispatch);
    const dropPendingDispatch = () => {
      this.pendingDispatches = this.pendingDispatches.filter(item => item !== pendingDispatch);
    };
    if (
      !this.dependencies.runs.registerFirstSessionCallback(
        runId,
        sessionId => void this.recordDispatch({ ...recordDraft, sessionId }, dropPendingDispatch),
        dropPendingDispatch,
      )
    )
      dropPendingDispatch();
    this.dependencies.onChanged();
    return panel.id;
  }

  private fillOnFirstReady(runId: string, text: string) {
    const fill = this.dependencies.runs.sendInputOnFirstReady(runId, toBracketedPaste(text));
    if (fill.kind === 'refused') throw new Error(encodeMessage('dispatchNotFilled'));
    fill.completionPromise.catch(error => this.dependencies.reportError(toErrorMessage(error)));
  }

  private async dispatchToExistingPanel(panel: DispatchablePanel, content: DispatchContent, method: DispatchMethod) {
    const run = panel.run;
    let knownSessionId: string | undefined;
    let onSessionKnown = (sessionId: string) => {
      knownSessionId = sessionId;
    };
    if (!this.dependencies.runs.registerFirstSessionCallback(run.id, sessionId => onSessionKnown(sessionId)))
      throw new Error(encodeMessage('dispatchPanelUnavailable'));
    await this.dependencies.runs.sendInput(run.id, toBracketedPaste(content.text));
    if (method === DispatchMethod.submit) await this.dependencies.runs.sendInput(run.id, '\r');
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
