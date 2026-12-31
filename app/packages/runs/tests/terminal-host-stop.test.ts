import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ignoreCleanupFailure } from '#shared/caught-error';
import { testDirectory } from '#test-support/directory';
import { killUnlessExited } from '#test-support/process-cleanup';
import { testNode } from '#test-support/test-node';
import { until } from '#test-support/until';
import { RunSupervision } from '../index';

process.execArgv.push('--require', resolve('app/packages/runs/tests/fixtures/process-inspection-faults.cjs'));

const runId = 'b';

async function startRunInHost(context: TestContext) {
  const directory = await testDirectory(context, 'terminal-host');
  const failingInspectionFile = join(directory, 'inspection-fails');
  const suspendedInspectionFile = join(directory, 'inspection-suspends');
  process.env.FAILING_INSPECTION_FILE = failingInspectionFile;
  process.env.SUSPENDED_INSPECTION_FILE = suspendedInspectionFile;
  const exitedRunIds: string[] = [],
    failures: string[] = [];
  let output = '';
  const supervision = new RunSupervision(directory, {
    onRunsChanged: () => {},
    onRunEvent: event => {
      if (event.kind === 'output') output += event.data;
    },
    onFailure: message => failures.push(message),
    onRunExited: exitedRunId => exitedRunIds.push(exitedRunId),
  });
  const findRunPid = () => Number(/READY:(\d+)/.exec(output)?.[1]);
  context.after(async () => {
    await rm(failingInspectionFile, { force: true });
    await ignoreCleanupFailure(supervision.shutdown());
    if (findRunPid()) killUnlessExited(findRunPid());
  });
  await supervision.startRun({
    runId,
    panelType: 'terminal',
    directory,
    command: { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] },
  });
  await until(() => findRunPid() > 0);
  return {
    supervision,
    exitedRunIds,
    failures,
    findRunPid,
    findRunState: () => supervision.findRunView(runId)?.run.state,
    breakInspection: () => writeFile(failingInspectionFile, ''),
    restoreInspection: () => rm(failingInspectionFile),
    suspendNextOwnerInspection: () => writeFile(suspendedInspectionFile, ''),
    hasSuspendedInspection: () => !existsSync(suspendedInspectionFile),
  };
}

test('a stop that failed can be requested again and then ends the run', async context => {
  const host = await startRunInHost(context);
  await host.breakInspection();
  await assert.rejects(host.supervision.stopRun(runId), /processInspectionFailed/);
  assert.equal(host.findRunState(), 'running');
  await host.restoreInspection();
  await host.supervision.stopRun(runId);
  assert.equal(host.findRunState(), 'stopped');
  assert.throws(() => process.kill(host.findRunPid(), 0), { code: 'ESRCH' });
});

test('a run that exits by itself after a failed stop is reported as exited', async context => {
  const host = await startRunInHost(context);
  await host.breakInspection();
  await assert.rejects(host.supervision.stopRun(runId), /processInspectionFailed/);
  await host.restoreInspection();
  process.kill(host.findRunPid(), 'SIGKILL');
  await until(() => host.exitedRunIds.length > 0);
  assert.deepEqual(host.exitedRunIds, [runId]);
});

test('a run whose cleanup failed after it exited by itself can still be stopped', async context => {
  const host = await startRunInHost(context);
  await host.breakInspection();
  process.kill(host.findRunPid(), 'SIGKILL');
  await until(() => host.failures.length > 0);
  await host.restoreInspection();
  await host.supervision.stopRun(runId);
  assert.equal(host.findRunState(), 'stopped');
});

test('a stop whose process inspection spans a suspension still ends the run', async context => {
  const host = await startRunInHost(context);
  await host.suspendNextOwnerInspection();
  await host.supervision.stopRun(runId);
  assert.ok(host.hasSuspendedInspection());
  assert.equal(host.findRunState(), 'stopped');
  assert.throws(() => process.kill(host.findRunPid(), 0), { code: 'ESRCH' });
});
