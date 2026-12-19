import type { TestContext } from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Database } from '../../../persistence/main';
import { RunState } from '../../../terminal/contract';
import { ForgeId } from '../../../forge/contract';
import { dispatchableTypes, type DispatchableType, type DispatchMethod } from '../../../panel-types/contract';
import { Dispatches, dispatchRecordsFormat, type ProjectPanelAccess } from '../../main';
import { buildDefaultSettingsByWorkflow, type DispatchPanelKind, type SettingsByWorkflow } from '../../contract';

export const issueUrl = 'https://github.com/acme/app/issues/7';
const projectId = 'project';
const newPanelId = 'new-panel',
  newRunId = 'new-run';
const existingPanelId = (panelType: DispatchableType) => `${panelType}-panel`;
const existingRunId = (panelType: DispatchableType) => `${panelType}-run`;
const existingPanels = dispatchableTypes.map(panelType => ({
  id: existingPanelId(panelType),
  type: panelType,
  run: { id: existingRunId(panelType), projectId, panelId: existingPanelId(panelType), state: RunState.running },
}));

export interface DispatchChoice {
  panelType: DispatchableType;
  panelKind: DispatchPanelKind;
  workflowId?: string;
  commandId?: string;
  invertMethod?: boolean;
}

export async function createDispatching(context: TestContext, settings: SettingsByWorkflow) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', 'dispatch-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const database = await Database.open(join(directory, 'projects.sqlite'), [dispatchRecordsFormat]);
  context.after(() => database.close());
  const launches: [DispatchableType, string | undefined][] = [];
  const inputs: [string, string][] = [];
  const firstReadyCallbacks: (() => void)[] = [];
  const dispatches = new Dispatches({
    database,
    supervision: {
      findPanelLocation: () => undefined,
      registerFirstSessionCallback: () => true,
      registerFirstReadyCallback: (_, onFirstReady) => firstReadyCallbacks.push(onFirstReady) > 0,
      sendInput: async (runId, data) => {
        inputs.push([runId, data]);
      },
    },
    changed: () => {},
    report: () => {},
  });
  const projectPanelAccess: ProjectPanelAccess = {
    findPanel: panelId => existingPanels.find(panel => panel.id === panelId),
    addPanel: async (panelType, initialInstruction) => {
      launches.push([panelType, initialInstruction]);
      const run = { id: newRunId, projectId, panelId: newPanelId, state: RunState.starting };
      return { panel: { id: newPanelId }, launch: { outcome: 'started', run, panelType } };
    },
  };
  return {
    launches,
    inputs,
    reportFirstReady: () => firstReadyCallbacks.forEach(onFirstReady => onFirstReady()),
    dispatch: ({
      panelType,
      panelKind,
      workflowId = 'matt',
      commandId = 'implement',
      invertMethod = false,
    }: DispatchChoice) =>
      dispatches.dispatch(
        {
          projectId,
          repository: { forge: ForgeId.github, host: 'github.com', id: 'R_1', path: 'acme/app' },
          issueUrl: () => issueUrl,
          projectPanelAccess,
        },
        {
          issue: { number: 7, title: 'Fix it' },
          workflowId,
          commandId,
          dispatchPanel:
            panelKind === 'new'
              ? { kind: 'new', panelType }
              : { kind: 'existing', panelId: existingPanelId(panelType) },
          invertMethod,
        },
        settings,
      ),
  };
}

export const runOf = (panelKind: DispatchPanelKind, panelType: DispatchableType) =>
  panelKind === 'new' ? newRunId : existingRunId(panelType);

export const settingsWith = (commandId: string, method: DispatchMethod) => {
  const settings = buildDefaultSettingsByWorkflow();
  settings.matt.commands[commandId] = { method };
  return settings;
};
