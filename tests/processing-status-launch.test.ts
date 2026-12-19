import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ProcessingStatus } from '../app/main/runs/processing-status';
import { statusAdapters } from '../app/packages/agent-status/main';
import type { Run } from '../app/shared/model';

test('a Copilot launch whose plugin cannot be written starts with the original command and shows Error', async t => {
  const directory = await mkdtemp(resolve("work/copilot-status-'$-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const processing = new ProcessingStatus(() => {}, join(directory, 'missing'), statusAdapters);
  t.after(() => processing.close());
  const command = { command: 'copilot', args: ['--model', 'user-model'] };
  assert.deepEqual(
    await processing.observeRunAndPrepareLaunch('unprepared', { panelType: 'copilot', command, directory }),
    {
      command,
      extraEnvironment: {},
    },
  );
  const run: Run = { id: 'unprepared', projectId: 'project', panelId: 'panel', state: 'running' };
  processing.trackRunState(run);
  assert.equal(processing.findProcessingState(run, 'copilot'), 'error');
});

test('an Antigravity launch hands its hooks the reporting context and shows Error until a hook reports', async t => {
  const directory = await mkdtemp(resolve('work/antigravity-status-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const processing = new ProcessingStatus(() => {}, directory, statusAdapters);
  t.after(() => processing.close());
  const command = { command: 'agy', args: ['--model', 'user-model'] };
  const prepared = await processing.observeRunAndPrepareLaunch('launch', {
    panelType: 'antigravity',
    command,
    directory,
  });
  assert.deepEqual(prepared.command, command);
  assert.deepEqual(Object.keys(prepared.extraEnvironment), ['VIBEBRIDGE_STATUS_CONTEXT']);
  const context = JSON.parse(prepared.extraEnvironment.VIBEBRIDGE_STATUS_CONTEXT);
  assert.equal(context.agent, 'antigravity');
  assert.equal(context.runId, 'launch');
  const run = { id: 'launch', projectId: 'project', panelId: 'panel', state: 'running' } as const;
  processing.trackRunState(run);
  assert.equal(processing.findProcessingState(run, 'antigravity'), 'error');
});
