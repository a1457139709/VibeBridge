import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { panelTypes, type StatusReportingType } from '../../../shared/panel-types';
import { testDirectory } from '../../../../tests/support/directory';
import { lostObservation, observeRun, openObservation, prepareLaunch, type Payload } from './support/observation';
import { withIsolatedOpenCodeConfiguration } from './support/opencode-configuration';

interface Contract {
  configured: string[];
  unsafe: string[] | null;
  ready: Payload[];
  busy: Payload[];
  waiting: Payload[];
  done: Payload[];
  auxiliary: Payload[];
  unclassified: Payload[];
}

const hook = (hook_event_name: string, fields: Payload = {}) => ({ hook_event_name, session_id: 'session', ...fields });
const copilotReport = (event: string, fields: Payload = {}) => ({
  event,
  sessionId: 'session',
  fromSubAgent: false,
  ...fields,
});
const fact = (type: string, fields: Payload = {}) => ({ type, isIdle: false, hasPendingMessages: false, ...fields });
const reportedFact = (type: string, fields: Payload = {}) => ({
  type,
  sessionID: 'session',
  currentSessionID: 'session',
  hasRunningSpawnedTask: false,
  ...fields,
});

type LaunchConfiguredType = Exclude<StatusReportingType, 'antigravity'>;

const contracts: Record<LaunchConfiguredType, Contract> = {
  codex: {
    configured: ['-c', 'hooks.Stop=[]'],
    unsafe: ['-c', 'hooks=1'],
    ready: [hook('SessionStart', { source: 'startup' })],
    busy: [hook('UserPromptSubmit', { turn_id: 'turn' })],
    waiting: [
      hook('UserPromptSubmit', { turn_id: 'turn' }),
      hook('PermissionRequest', { turn_id: 'turn', tool_use_id: 'approval', tool_name: 'Bash' }),
    ],
    done: [hook('UserPromptSubmit', { turn_id: 'turn' }), hook('Stop', { turn_id: 'turn' })],
    auxiliary: [hook('UserPromptSubmit', { turn_id: 'turn' }), hook('SessionEnd')],
    unclassified: [hook('Unclassified')],
  },
  claude: {
    configured: ['--settings', 'settings.json'],
    unsafe: ['--settings', '[]'],
    ready: [hook('SessionStart', { source: 'startup' })],
    busy: [hook('UserPromptSubmit')],
    waiting: [hook('UserPromptSubmit'), hook('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 'question' })],
    done: [hook('UserPromptSubmit'), hook('Stop')],
    auxiliary: [hook('UserPromptSubmit'), hook('SessionEnd')],
    unclassified: [hook('Unclassified')],
  },
  pi: {
    configured: ['--extension', './mine.mjs'],
    unsafe: null,
    ready: [fact('session_start', { isIdle: true, sessionId: 'session' })],
    busy: [fact('agent_start')],
    waiting: [fact('agent_start'), fact('ui_prompt_start')],
    done: [
      fact('agent_start'),
      fact('message_end', { message: { role: 'assistant', stopReason: 'stop' } }),
      fact('agent_settled', { isIdle: true }),
    ],
    auxiliary: [fact('agent_start'), fact('turn_start')],
    unclassified: [fact('unclassified')],
  },
  opencode: {
    configured: ['--model', 'provider/model'],
    unsafe: null,
    ready: [{ type: 'session.current', currentSessionID: 'session', status: 'idle' }],
    busy: [reportedFact('session.execution.started')],
    waiting: [reportedFact('session.execution.started'), reportedFact('permission.asked', { waitID: 'per_wait' })],
    done: [reportedFact('session.execution.started'), reportedFact('session.execution.succeeded')],
    auxiliary: [
      reportedFact('session.execution.started'),
      reportedFact('permission.replied', { waitID: 'per_unknown' }),
    ],
    unclassified: [reportedFact('unclassified')],
  },
  copilot: {
    configured: ['--plugin-dir', './mine'],
    unsafe: null,
    ready: [copilotReport('sessionStart', { source: 'new' })],
    busy: [copilotReport('userPromptSubmitted', { systemNotification: false })],
    waiting: [
      copilotReport('userPromptSubmitted', { systemNotification: false }),
      copilotReport('notification', { notification_type: 'permission_prompt' }),
    ],
    done: [copilotReport('userPromptSubmitted', { systemNotification: false }), copilotReport('agentStop')],
    auxiliary: [
      copilotReport('userPromptSubmitted', { systemNotification: false }),
      copilotReport('notification', { notification_type: 'shell_completed' }),
    ],
    unclassified: [copilotReport('unclassified')],
  },
};

const retirements = new Map<LaunchConfiguredType, { endSession: Payload[]; fromEndedSession: Payload }>([
  [
    'codex',
    {
      endSession: [
        hook('SessionStart', { source: 'startup', session_id: 'old' }),
        hook('SessionStart', { source: 'clear' }),
      ],
      fromEndedSession: hook('Stop', { session_id: 'old' }),
    },
  ],
  [
    'claude',
    {
      endSession: [
        hook('SessionStart', { source: 'startup', session_id: 'old' }),
        hook('SessionStart', { source: 'clear' }),
      ],
      fromEndedSession: hook('Stop', { session_id: 'old' }),
    },
  ],
  [
    'copilot',
    {
      endSession: [copilotReport('userPromptSubmitted', { systemNotification: false }), copilotReport('sessionEnd')],
      fromEndedSession: copilotReport('agentStop'),
    },
  ],
]);

const progress = new Map<LaunchConfiguredType, (id: string) => Payload>([
  ['codex', id => hook('PreToolUse', { turn_id: 'turn', tool_use_id: id, tool_name: 'Bash' })],
  ['claude', id => hook('PreToolUse', { tool_name: 'Read', tool_use_id: id })],
  ['pi', () => fact('tool_execution_start')],
  ['opencode', () => reportedFact('session.execution.started')],
]);

const launchConfiguredTypes = panelTypes.filter((type): type is LaunchConfiguredType => type in contracts);

for (const agent of launchConfiguredTypes) {
  const contract = contracts[agent];

  test(`${agent}: launch preparation keeps the user's arguments, rejects unsafe configuration and cleans up`, async t => {
    const directory = await testDirectory(t, 'agent-status-contract');
    const resources = join(directory, 'resources');
    await writeFile(join(directory, 'settings.json'), '{}');
    await mkdir(resources);
    const prepare = (args: string[]) =>
      withIsolatedOpenCodeConfiguration(directory, () =>
        prepareLaunch(t, {
          panelType: agent,
          command: { command: 'cli', args },
          directory,
          resourceDirectory: resources,
        }),
      );
    for (const before of [[], contract.configured]) {
      const args = [...before, '--', 'literal --settings'];
      const prepared = await prepare(args);
      const { VIBEBRIDGE_STATUS_CONTEXT: credentials, ...reporterEnvironment } = prepared.extraEnvironment;
      assert.ok(credentials, 'reporting credentials are issued');
      assert.equal(prepared.command.command, 'cli');
      assert.deepEqual(prepared.command.args.slice(0, before.length), before);
      assert.deepEqual(prepared.command.args.slice(-2), ['--', 'literal --settings']);
      assert.notDeepEqual([prepared.command.args, reporterEnvironment], [args, {}], 'the Status Reporter is added');
      await prepared.release();
      assert.deepEqual(await readdir(resources), [], 'no invocation resources remain');
    }
    if (contract.unsafe) {
      const { command, extraEnvironment } = await prepare(contract.unsafe);
      assert.deepEqual(command, { command: 'cli', args: contract.unsafe });
      assert.deepEqual(extraEnvironment, {}, 'no reporting credentials are issued');
    }
  });

  test(`${agent}: each sample reaches its state, auxiliary facts keep it and unclassified facts are Error`, async t => {
    const observe = await openObservation(t);
    for (const [sample, facts, expected] of [
      ['ready', contract.ready, 'ready'],
      ['busy', contract.busy, 'busy'],
      ['waiting', contract.waiting, 'needs-input'],
      ['done', contract.done, 'done'],
      ['auxiliary', contract.auxiliary, 'busy'],
      ['unclassified', [...contract.ready, ...contract.unclassified], 'error'],
    ] as const) {
      const run = await observe(agent);
      assert.equal(await run.reportAll(facts), expected, sample);
    }
  });

  test(`${agent}: the ready sample reports its session ID, which lost observation keeps`, async t => {
    const run = await observeRun(t, agent);
    assert.equal(run.session(), undefined);
    await run.reportAll(contract.ready);
    assert.equal(run.session(), 'session');
    assert.equal(await run(lostObservation), 'error');
    assert.equal(run.session(), 'session');
  });

  test(`${agent}: two runs keep their sessions apart`, async t => {
    const observe = await openObservation(t);
    const reporting = await observe(agent),
      silent = await observe(agent);
    await reporting.reportAll(contract.ready);
    assert.equal(silent.session(), undefined);
  });
}

for (const [agent, { endSession, fromEndedSession }] of retirements) {
  test(`${agent}: lost observation keeps an ended session retired`, async t => {
    const retired = await observeRun(t, agent);
    await retired.reportAll([...endSession, lostObservation]);
    assert.equal(await retired(fromEndedSession), 'error', 'a fact of the ended session establishes no state');
  });
}

for (const [agent, progressFact] of progress) {
  const contract = contracts[agent];

  test(`${agent}: lost observation ends a wait`, async t => {
    const waiting = await observeRun(t, agent);
    await waiting.reportAll(contract.waiting);
    assert.equal(await waiting(progressFact('first')), 'needs-input', 'a wait outlives progress');
    await waiting(lostObservation);
    assert.equal(await waiting(progressFact('second')), 'busy');
  });

  test(`${agent}: two runs keep their waits apart`, async t => {
    const observe = await openObservation(t);
    const first = await observe(agent),
      second = await observe(agent);
    await first.reportAll(contract.waiting);
    await second.reportAll(contract.busy);
    assert.equal(await second(progressFact('progress')), 'busy');
    assert.equal(await first(progressFact('progress')), 'needs-input');
  });
}
