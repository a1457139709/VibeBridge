import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Dispatches, type DispatchRepository, type RunAccess } from '../../app/main/dispatch/dispatches';
import { dispatchRecordsFormat } from '../../app/main/dispatch/dispatch-storage';
import { Database } from '#packages/persistence/index';
import { RunState, type InputAcceptance, type LaunchResult, type PanelView, type Run } from '#shared/model';
import type { DispatchableType } from '#shared/dispatch/dispatch-declarations';
import type { DispatchRequest } from '#shared/dispatch/dispatch-request';
import { buildDefaultSettings } from '#shared/settings/settings';
import { requireValue } from '../../app/renderer/common/required';
import { testDirectory } from './directory';

export const toPastedInput = (text: string) => `\x1b[200~${text}\x1b[201~`;

export const buildFakeRepository = (path: string): DispatchRepository => ({
  repository: { forgeId: 'github', host: 'github.com', id: `R_${path}`, path },
  buildIssueUrl: number => `https://github.com/${path}/issues/${number}`,
});

interface ObservedRun {
  run: Run;
  sessionId?: string;
  reportedReady: boolean;
  canReportReady: boolean;
  sessionIdStartedByInput?: string;
  sessionWaits: ((sessionId: string | undefined) => void)[];
  heldInputs: { endWait: (reportedReady: boolean) => void; completionPromise: Promise<void> }[];
  inputs: string[];
}

export class InMemoryRuns implements RunAccess {
  inputFailure?: Error;
  private observedRunsById = new Map<string, ObservedRun>();
  startRun(projectId: string, panelId: string): Run {
    const run: Run = { id: randomUUID(), projectId, panelId, state: RunState.running };
    this.observedRunsById.set(run.id, {
      run,
      reportedReady: false,
      canReportReady: true,
      sessionWaits: [],
      heldInputs: [],
      inputs: [],
    });
    return run;
  }
  private requireObservedRun(runId: string) {
    return requireValue(this.observedRunsById.get(runId), `the live run ${runId}`);
  }
  readInput(runId: string) {
    return this.requireObservedRun(runId).inputs.join('');
  }
  reportSession(runId: string, sessionId: string) {
    const observedRun = this.requireObservedRun(runId);
    observedRun.sessionId = sessionId;
    for (const endWait of observedRun.sessionWaits.splice(0)) endWait(sessionId);
  }
  startSessionOnInput(runId: string, sessionId: string) {
    this.requireObservedRun(runId).sessionIdStartedByInput = sessionId;
  }
  async reportReady(runId: string) {
    const observedRun = this.requireObservedRun(runId);
    observedRun.reportedReady = true;
    await this.endReadyReportWaits(observedRun, true);
  }
  async endRun(runId: string) {
    const observedRun = this.requireObservedRun(runId);
    this.observedRunsById.delete(runId);
    for (const endWait of observedRun.sessionWaits) endWait(undefined);
    await this.endReadyReportWaits(observedRun, false);
  }
  loseReadyReports(runId: string) {
    this.requireObservedRun(runId).canReportReady = false;
  }
  private async endReadyReportWaits({ heldInputs }: ObservedRun, reportedReady: boolean) {
    const endedInputs = heldInputs.splice(0);
    for (const { endWait } of endedInputs) endWait(reportedReady);
    await Promise.allSettled(endedInputs.map(({ completionPromise }) => completionPromise));
  }
  async sendInput(runId: string, input: string) {
    if (this.inputFailure) throw this.inputFailure;
    const { inputs, sessionIdStartedByInput } = this.requireObservedRun(runId);
    inputs.push(input);
    if (sessionIdStartedByInput) this.reportSession(runId, sessionIdStartedByInput);
  }
  findSessionId(runId: string) {
    return this.observedRunsById.get(runId)?.sessionId;
  }
  async waitForFirstSession(runId: string) {
    const observedRun = this.observedRunsById.get(runId);
    if (!observedRun || observedRun.sessionId) return observedRun?.sessionId;
    return new Promise<string | undefined>(resolve => observedRun.sessionWaits.push(resolve));
  }
  sendInputOnFirstReadyReport(runId: string, input: string): InputAcceptance {
    const observedRun = this.observedRunsById.get(runId);
    if (!observedRun?.canReportReady) return { kind: 'refused' };
    if (observedRun.reportedReady) return { kind: 'accepted', completionPromise: this.sendInput(runId, input) };
    let endWait: (reportedReady: boolean) => void = () => {};
    const completionPromise = new Promise<boolean>(resolve => {
      endWait = resolve;
    }).then(reportedReady => (reportedReady ? this.sendInput(runId, input) : undefined));
    observedRun.heldInputs.push({ endWait, completionPromise });
    return { kind: 'accepted', completionPromise };
  }
}

export interface FakeProject {
  id: string;
  name: string;
  repository: DispatchRepository | null;
  panels: (PanelView & { run: Run })[];
}

export async function createDispatchesFixture(context: TestContext) {
  const database = await Database.open(join(await testDirectory(context, 'dispatches'), 'projects.sqlite'), [
    dispatchRecordsFormat,
  ]);
  context.after(() => database.close());
  const runs = new InMemoryRuns();
  const projects: FakeProject[] = ['project', 'other-project'].map(id => ({
    id,
    name: id,
    repository: buildFakeRepository('octo/tools'),
    panels: [],
  }));
  const [project, otherProject] = projects;
  const errors: string[] = [];
  const initialInstructionsByRun = new Map<string, string | undefined>();
  let workflows = buildDefaultSettings().workflows;
  let changeCount = 0;
  let onPanelLaunched = async (_run: Run) => {};
  let buildLaunch = (run: Run, panelType: DispatchableType): LaunchResult => ({ outcome: 'started', run, panelType });

  const openPanel = ({ id: projectId, panels }: FakeProject, type: DispatchableType = 'claude') => {
    const panelId = randomUUID();
    const panel = { id: panelId, type, run: runs.startRun(projectId, panelId) };
    panels.push(panel);
    return panel;
  };

  const openDispatches = async () => {
    let loadedProjects: FakeProject[] | undefined;
    const requireLoadedProjects = () => requireValue(loadedProjects, 'the projects, which load after the records');
    const requireProject = (projectId: string) =>
      requireValue(
        requireLoadedProjects().find(({ id }) => id === projectId),
        projectId,
      );
    const dispatches = new Dispatches({
      database,
      runs,
      findRepository: projectId => requireProject(projectId).repository,
      panels: {
        findPanelView: (projectId, panelId) => requireProject(projectId).panels.find(({ id }) => id === panelId),
        addPanel: async (projectId, panelType, initialInstruction) => {
          const { run, ...panel } = openPanel(requireProject(projectId), panelType);
          initialInstructionsByRun.set(run.id, initialInstruction);
          await onPanelLaunched(run);
          return { panel, launch: buildLaunch(run, panelType) };
        },
        isPanelOpen: panelId => requireLoadedProjects().some(({ panels }) => panels.some(({ id }) => id === panelId)),
        findPanelLocation: sessionId =>
          requireLoadedProjects()
            .flatMap(({ id: projectId, panels }) => panels.map(({ id: panelId, run }) => ({ projectId, panelId, run })))
            .filter(({ run }) => runs.findSessionId(run.id) === sessionId)
            .map(({ projectId, panelId }) => ({ projectId, panelId }))[0],
      },
      readWorkflowSettings: () => {
        requireLoadedProjects();
        return workflows;
      },
      onChanged: () => changeCount++,
      reportError: message => errors.push(message),
    });
    await dispatches.restoreRecords(projects);
    loadedProjects = projects;
    return dispatches;
  };

  const buildRequest = (panelId: string, issueNumber = 7): DispatchRequest => ({
    issue: { number: issueNumber, title: `Issue ${issueNumber}` },
    workflowId: 'matt',
    commandId: 'implement',
    dispatchPanel: { kind: 'existing', panelId },
    invertMethod: false,
  });
  const buildNewPanelRequest = (issueNumber = 7): DispatchRequest => ({
    ...buildRequest('', issueNumber),
    dispatchPanel: { kind: 'new', panelType: 'claude' },
  });

  return {
    dispatches: await openDispatches(),
    reopenDispatches: openDispatches,
    database,
    runs,
    project,
    otherProject,
    errors,
    countChanges: () => changeCount,
    openPanel,
    setPanelLaunchedCallback(callback: (run: Run) => Promise<void>) {
      onPanelLaunched = callback;
    },
    failLaunches() {
      buildLaunch = (run, panelType) => ({ outcome: 'failed', run, panelType });
    },
    leaveLaunchesUnconfirmed(reason: string) {
      buildLaunch = (run, panelType) => ({ outcome: 'unconfirmed', run, panelType, reason });
    },
    refuseRecordSaves: (reason: string) =>
      database.write([
        {
          sql: `CREATE TRIGGER refuse_records BEFORE INSERT ON dispatches_with_skill BEGIN SELECT RAISE(ABORT, '${reason}'); END`,
          parameters: [],
        },
      ]),
    removePanel(panelId: string) {
      for (const { panels } of projects) {
        const index = panels.findIndex(({ id }) => id === panelId);
        if (index >= 0) panels.splice(index, 1);
      }
    },
    findInitialInstruction: (runId: string) => initialInstructionsByRun.get(runId),
    setCommandMethod(commandId: string, method: 'submit' | 'fill') {
      workflows = structuredClone(workflows);
      const command = workflows.matt.commands[commandId];
      assert.ok(command, `the matt workflow has the command ${commandId}`);
      command.method = method;
    },
    buildRequest,
    buildNewPanelRequest,
    buildFillNewPanelRequest: (): DispatchRequest => ({ ...buildNewPanelRequest(), invertMethod: true }),
  };
}

export const listRecordedSessions = (dispatches: Dispatches, projectId: string) =>
  dispatches.buildDispatchRecordViews(projectId).map(({ issueNumber, sessionId }) => [issueNumber, sessionId]);

export async function dispatchToSession(context: TestContext) {
  const f = await createDispatchesFixture(context);
  const panel = f.openPanel(f.project);
  f.runs.reportSession(panel.run.id, 'session');
  const result = await f.dispatches.dispatchIssue(f.project.id, f.buildRequest(panel.id));
  const location = { projectId: f.project.id, panelId: panel.id };
  return { ...f, panel, result, location };
}
