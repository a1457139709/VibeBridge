import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { hostReportSchema, type HostReport, type HostRequest } from '#terminal/protocol';
import { killUnlessExited } from './support/process-cleanup';
import { testNode } from './support/test-node';
import { until } from './support/until';

const runId = 'b';

async function startHostWithRun(context: TestContext) {
  const directory = await mkdtemp(resolve('work/terminal-host-'));
  const failingInspectionFile = join(directory, 'inspection-fails');
  const host = fork(join(__dirname, 'terminal.cjs'), [], {
    execArgv: ['--require', resolve('tests/fixtures/failing-process-inspection.cjs')],
    env: {
      ...process.env,
      VIBEBRIDGE_HOST_OWNER: 'a',
      VIBEBRIDGE_FAULT_FILE: join(directory, 'last-failure.json'),
      FAILING_INSPECTION_FILE: failingInspectionFile,
    },
    stdio: ['ignore', 'inherit', 'ignore', 'ipc'],
  });
  const exitPromise = once(host, 'exit');
  const reports: HostReport[] = [];
  host.on('message', message => reports.push(hostReportSchema.parse(message)));
  const sendRequest = (request: HostRequest) => host.send(request);
  const findAnswer = (id: number) =>
    reports.find(report => (report.kind === 'reply' || report.kind === 'error') && report.id === id)?.kind;
  const readOutput = () =>
    reports
      .map(report => (report.kind === 'event' && report.event.kind === 'output' ? report.event.data : ''))
      .join('');
  const findRunPid = () => Number(/READY:(\d+)/.exec(readOutput())?.[1]);
  context.after(async () => {
    await rm(failingInspectionFile, { force: true });
    if (host.connected) host.disconnect();
    await exitPromise;
    killUnlessExited(findRunPid());
    await rm(directory, { recursive: true, force: true });
  });
  sendRequest({
    id: 1,
    operation: 'start',
    value: {
      id: runId,
      panelId: 'panel',
      projectId: 'project',
      directory,
      command: { command: testNode, args: [resolve('tests/fixtures/interactive.cjs')] },
      extraEnvironment: {},
    },
  });
  await until(() => findAnswer(1) === 'reply' && findRunPid() > 0);
  return {
    sendRequest,
    findAnswer,
    findRunPid,
    hasReportedExit: () => reports.some(report => report.kind === 'event' && report.event.kind === 'exit'),
    hasReportedFailure: () => reports.some(report => report.kind === 'failure'),
    breakInspection: () => writeFile(failingInspectionFile, ''),
    restoreInspection: () => rm(failingInspectionFile),
  };
}

test('a stop that failed can be requested again and then ends the run', async context => {
  const host = await startHostWithRun(context);
  await host.breakInspection();
  host.sendRequest({ id: 2, operation: 'stop', value: { runId } });
  await until(() => host.findAnswer(2) === 'error');
  await host.restoreInspection();
  host.sendRequest({ id: 3, operation: 'stop', value: { runId } });
  await until(() => host.findAnswer(3) !== undefined);
  assert.equal(host.findAnswer(3), 'reply');
  assert.ok(host.hasReportedExit());
  assert.throws(() => process.kill(host.findRunPid(), 0), { code: 'ESRCH' });
});

test('a run that exits by itself after a failed stop is reported as exited', async context => {
  const host = await startHostWithRun(context);
  await host.breakInspection();
  host.sendRequest({ id: 2, operation: 'stop', value: { runId } });
  await until(() => host.findAnswer(2) === 'error');
  await host.restoreInspection();
  process.kill(host.findRunPid(), 'SIGKILL');
  await until(host.hasReportedExit);
});

test('a run whose cleanup failed after it exited by itself can still be stopped', async context => {
  const host = await startHostWithRun(context);
  await host.breakInspection();
  process.kill(host.findRunPid(), 'SIGKILL');
  await until(host.hasReportedFailure);
  await host.restoreInspection();
  host.sendRequest({ id: 2, operation: 'stop', value: { runId } });
  await until(() => host.findAnswer(2) !== undefined);
  assert.equal(host.findAnswer(2), 'reply');
  assert.ok(host.hasReportedExit());
});
