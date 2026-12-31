import { encodeReference, encodeMessage } from '#shared/messages';
import { isSameRepository, type RepositoryReference } from '#packages/forge/domain';
import { DispatchMethod } from './dispatch-method';
import {
  dispatchRequestSchema,
  type DispatchPanel,
  type DispatchRecordView,
  type DispatchRequest,
  type DispatchResult,
} from './dispatch-protocol';
import type { SettingsByWorkflow } from './workflow-settings';
import { canReceiveDispatch, type DispatchablePanel } from './dispatchable-panel';
import { resolveRequestedCommandAvailability } from './dispatch-instruction';
import type { InputAcceptance } from '#packages/runs/domain';
import type { PanelCreation, PanelView } from '#shared/model';
import type { DispatchableType } from './dispatch-declarations';
import type { Database } from '#packages/persistence/index';
import type { PendingWrite } from '#shared/pending-write';
import type { StoredProject } from '#shared/project-data';
import {
  buildAppendDispatchRecordStatement,
  buildDeleteProjectDispatchRecordsStatement,
  readDispatchRecords,
  type DispatchRecord,
} from './dispatch-storage';
import { toErrorMessage } from '#shared/caught-error';

type DispatchLocation = NonNullable<DispatchRecordView['location']>;

type ResolvedDispatchPanel =
  | { kind: 'new'; panelType: DispatchableType }
  | { kind: 'existing'; panelType: DispatchableType; panel: DispatchablePanel<PanelView> };

const toBracketedPaste = (text: string) => `\x1b[200~${text}\x1b[201~`;

interface RunAccess {
  sendInput(runId: string, input: string): Promise<void>;
  findSessionId(runId: string): string | undefined;
  waitForFirstSession(runId: string): Promise<string | undefined>;
  sendInputOnFirstReadyReport(runId: string, input: string): InputAcceptance;
}

interface PanelAccess {
  findPanelView(projectId: string, panelId: string): PanelView | undefined;
  addPanel(
    projectId: string,
    panelType: DispatchableType,
    initialInstruction: string | undefined,
  ): Promise<PanelCreation>;
  isPanelOpen(panelId: string): boolean;
  findPanelLocation(sessionId: string): DispatchLocation | undefined;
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
  panels: PanelAccess;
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
        this.toDispatchRecordView(
          record,
          record.sessionId,
          this.dependencies.panels.findPanelLocation(record.sessionId),
        ),
      );
    const pendingViews = this.pendingDispatches
      .filter(({ recordDraft }) => isShown(recordDraft))
      .map(({ panelId, recordDraft }) =>
        this.toDispatchRecordView(
          recordDraft,
          undefined,
          this.dependencies.panels.isPanelOpen(panelId) ? { projectId, panelId } : undefined,
        ),
      );
    return [...recordViews, ...pendingViews].sort((a, b) => a.dispatchedAt.localeCompare(b.dispatchedAt));
  }

  private toDispatchRecordView(
    { issueNumber, dispatchedAt, panelType, skill }: DispatchRecordDraft,
    sessionId: string | undefined,
    location: DispatchLocation | undefined,
  ): DispatchRecordView {
    return { issueNumber, dispatchedAt, panelType, skill, sessionId, location: location ?? null };
  }

  private resolveDispatchPanel(projectId: string, dispatchPanel: DispatchPanel): ResolvedDispatchPanel {
    if (dispatchPanel.kind === 'new') return dispatchPanel;
    const panel = this.dependencies.panels.findPanelView(projectId, dispatchPanel.panelId);
    if (!panel) throw new Error(encodeMessage('panelMissing'));
    if (!canReceiveDispatch(panel)) throw new Error(encodeMessage('dispatchPanelUnavailable'));
    return { kind: 'existing', panelType: panel.type, panel };
  }

  async dispatchIssue(projectId: string, request: DispatchRequest): Promise<DispatchResult> {
    const dispatchRepository = this.dependencies.findRepository(projectId);
    if (!dispatchRepository) throw new Error(encodeMessage('noRepositoryBound'));
    const { repository, buildIssueUrl } = dispatchRepository;
    const { issue, workflowId, commandId, dispatchPanel, invertMethod } = dispatchRequestSchema.parse(request);
    const resolvedPanel = this.resolveDispatchPanel(projectId, dispatchPanel);
    const { panelType } = resolvedPanel;
    const availability = resolveRequestedCommandAvailability(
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
    return { panelId, submitted: method === DispatchMethod.submit };
  }

  private async dispatchToNewPanel(content: DispatchContent, method: DispatchMethod) {
    const recordDraft = stampDispatchTime(content);
    const { panel, launch } = await this.dependencies.panels.addPanel(
      recordDraft.projectId,
      recordDraft.panelType,
      method === DispatchMethod.submit ? recordDraft.text : undefined,
    );
    if (launch.outcome === 'failed') throw new Error(encodeMessage('launchFailed'));
    if (launch.outcome === 'unconfirmed') this.dependencies.reportError(launch.reason);
    const runId = launch.run.id;
    if (method === DispatchMethod.fill) this.fillInstructionOnFirstReadyReport(runId, recordDraft.text);
    void this.recordDispatchOnFirstSession(
      { panelId: panel.id, recordDraft },
      this.dependencies.runs.waitForFirstSession(runId),
    );
    this.dependencies.onChanged();
    return panel.id;
  }

  private fillInstructionOnFirstReadyReport(runId: string, text: string) {
    const acceptance = this.dependencies.runs.sendInputOnFirstReadyReport(runId, toBracketedPaste(text));
    if (acceptance.kind === 'refused') throw new Error(encodeMessage('dispatchNotFilled'));
    acceptance.completionPromise.catch(error => this.dependencies.reportError(toErrorMessage(error)));
  }

  private async dispatchToExistingPanel(
    panel: DispatchablePanel<PanelView>,
    content: DispatchContent,
    method: DispatchMethod,
  ) {
    const run = panel.run;
    const firstSessionPromise = this.dependencies.runs.waitForFirstSession(run.id);
    await this.dependencies.runs.sendInput(run.id, toBracketedPaste(content.text));
    if (method === DispatchMethod.submit) await this.dependencies.runs.sendInput(run.id, '\r');
    const recordingPromise = this.recordDispatchOnFirstSession(
      { panelId: panel.id, recordDraft: stampDispatchTime(content) },
      firstSessionPromise,
    );
    if (this.dependencies.runs.findSessionId(run.id)) await recordingPromise;
    else this.dependencies.onChanged();
    return panel.id;
  }

  private async recordDispatchOnFirstSession(
    pendingDispatch: PendingDispatch,
    firstSessionPromise: Promise<string | undefined>,
  ) {
    this.pendingDispatches.push(pendingDispatch);
    const sessionId = await firstSessionPromise;
    const record = sessionId ? await this.saveRecord({ ...pendingDispatch.recordDraft, sessionId }) : undefined;
    this.pendingDispatches = this.pendingDispatches.filter(item => item !== pendingDispatch);
    if (record) this.records.push(record);
    this.dependencies.onChanged();
  }

  private async saveRecord(record: DispatchRecord) {
    try {
      await this.dependencies.database.write([buildAppendDispatchRecordStatement(record)]);
      return record;
    } catch (error) {
      this.dependencies.reportError(toErrorMessage(error));
      return undefined;
    }
  }

  prepareDeletion(projectId: string): PendingWrite {
    return {
      statements: [buildDeleteProjectDispatchRecordsStatement(projectId)],
      applyToMemory: () => {
        this.records = this.records.filter(record => record.projectId !== projectId);
        this.pendingDispatches = this.pendingDispatches.filter(
          ({ recordDraft }) => recordDraft.projectId !== projectId,
        );
      },
    };
  }
}
