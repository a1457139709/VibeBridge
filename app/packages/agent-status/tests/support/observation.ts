import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { LaunchCommand, Run } from '../../../../shared/model';
import type { StatusReportingType } from '../../../../shared/panel-types';
import { testDirectory } from '../../../../../tests/support/directory';
import { ProcessingStatus } from '../../processing-status';
import { withIsolatedOpenCodeConfiguration } from './opencode-configuration';

export type Payload = Record<string, unknown>;

export const lostObservation = { observation: 'lost' };

interface Launch {
  panelType: StatusReportingType;
  command: LaunchCommand;
  directory: string;
  resourceDirectory: string;
}

export async function prepareLaunch(
  context: TestContext,
  { panelType, command, directory, resourceDirectory }: Launch,
) {
  const processing = new ProcessingStatus(() => {}, resourceDirectory);
  context.after(() => processing.close());
  const prepared = await processing.observeRunAndPrepareLaunch('launch', { panelType, command, directory });
  return { ...prepared, release: () => processing.close() };
}

export async function openObservation(context: TestContext) {
  const directory = await testDirectory(context, 'agent-status');
  const processing = new ProcessingStatus(() => {}, directory);
  context.after(() => processing.close());
  let runs = 0;
  return async (panelType: StatusReportingType, defaults: Payload = {}) => {
    const id = `run-${++runs}`;
    const run: Run = { id, projectId: 'project', panelId: id, state: 'running' };
    const { extraEnvironment } = await withIsolatedOpenCodeConfiguration(directory, () =>
      processing.observeRunAndPrepareLaunch(id, { panelType, command: { command: 'cli', args: [] }, directory }),
    );
    const credentials = JSON.parse(extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT);
    processing.trackRunState(run);
    const report = async (payload: Payload) => {
      const response = await fetch(credentials.url, {
        method: 'POST',
        body: JSON.stringify({ ...credentials, payload: { ...defaults, ...payload } }),
      });
      await response.text();
      assert.equal(response.status, 204, JSON.stringify(payload));
      return processing.findProcessingState(run, panelType);
    };
    const reportAll = async (payloads: readonly Payload[]) => {
      for (const payload of payloads) await report(payload);
      return processing.findProcessingState(run, panelType);
    };
    return Object.assign(report, { reportAll, session: () => processing.findSessionId(id) });
  };
}

export async function observeRun(context: TestContext, panelType: StatusReportingType, defaults?: Payload) {
  const observe = await openObservation(context);
  return observe(panelType, defaults);
}
