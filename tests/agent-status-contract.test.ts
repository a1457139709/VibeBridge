import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { StatusReportingType } from '../app/packages/panel-types/contract';
import type { Outcome, Payload, StatusAdapter } from '../app/main/agent-status/adapter';
import { codexStatusAdapter } from '../app/main/agent-status/codex/status';
import { claudeStatusAdapter } from '../app/main/agent-status/claude/status';
import { piStatusAdapter } from '../app/main/agent-status/pi/status';
import { openCodeStatusAdapter } from '../app/main/agent-status/opencode/status';
import { copilotStatusAdapter } from '../app/main/agent-status/copilot/status';

interface Contract {
  adapter: StatusAdapter;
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
    adapter: codexStatusAdapter,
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
    adapter: claudeStatusAdapter,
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
    adapter: piStatusAdapter,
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
    adapter: openCodeStatusAdapter,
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
    adapter: copilotStatusAdapter,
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

function observe(adapter: StatusAdapter) {
  const interpreter = adapter.createInterpreter();
  const accept = (payload: Payload): Outcome => {
    const outcome = interpreter.interpretFact(payload);
    if (outcome === 'error') interpreter.clearOutcomeState();
    return outcome;
  };
  return { interpreter, accept, feed: (facts: Payload[]) => facts.map(accept).at(-1) };
}

for (const [agent, contract] of Object.entries(contracts)) {
  test(`${agent}: launch preparation keeps the user's arguments, rejects unsafe configuration and cleans up`, async () => {
    const directory = await mkdtemp(resolve('work/agent-status-contract-'));
    try {
      const resources = join(directory, 'resources');
      await writeFile(join(directory, 'settings.json'), '{}');
      await mkdir(resources);
      for (const before of [[], contract.configured]) {
        const command = { command: 'cli', args: [...before, '--', 'literal --settings'] };
        const prepared = await contract.adapter.addStatusReporter({
          command,
          directory,
          resourceDirectory: resources,
        });
        assert.equal(prepared.command.command, 'cli');
        assert.deepEqual(prepared.command.args.slice(0, before.length), before);
        assert.deepEqual(prepared.command.args.slice(-2), ['--', 'literal --settings']);
        assert.notDeepEqual(
          [prepared.command.args, prepared.extraEnvironment],
          [command.args, undefined],
          'the Status Reporter is added',
        );
        await prepared.cleanup?.();
        await prepared.cleanup?.();
        assert.deepEqual(await readdir(resources), [], 'no invocation resources remain');
      }
      if (contract.unsafe)
        await assert.rejects(
          contract.adapter.addStatusReporter({
            command: { command: 'cli', args: contract.unsafe },
            directory,
            resourceDirectory: resources,
          }),
        );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test(`${agent}: each sample reaches its state, auxiliary facts keep it and unclassified facts are Error`, () => {
    for (const [sample, expected] of [
      ['ready', 'ready'],
      ['busy', 'busy'],
      ['waiting', 'needs-input'],
      ['done', 'done'],
      ['auxiliary', 'keep'],
      ['unclassified', 'error'],
    ] as const) {
      assert.equal(observe(contract.adapter).feed(contract[sample]), expected, sample);
    }
  });

  test(`${agent}: the ready sample reports its session ID, which discarding evidence keeps`, () => {
    const run = observe(contract.adapter);
    assert.equal(run.interpreter.findSessionId(), undefined);
    run.feed(contract.ready);
    assert.equal(run.interpreter.findSessionId(), 'session');
    run.interpreter.clearOutcomeState();
    assert.equal(run.interpreter.findSessionId(), 'session');
  });

  test(`${agent}: interpreters of two runs keep their sessions apart`, () => {
    const reporting = observe(contract.adapter),
      silent = observe(contract.adapter);
    reporting.feed(contract.ready);
    assert.equal(silent.interpreter.findSessionId(), undefined);
  });
}

for (const [agent, { endSession, fromEndedSession }] of retirements) {
  test(`${agent}: discarding evidence keeps an ended session retired`, () => {
    const retired = observe(contracts[agent].adapter);
    retired.feed(endSession);
    retired.interpreter.clearOutcomeState();
    assert.equal(retired.accept(fromEndedSession), 'discard');
  });
}

for (const [agent, progressFact] of progress) {
  const contract = contracts[agent];

  test(`${agent}: discarding evidence ends a wait`, () => {
    const waiting = observe(contract.adapter);
    waiting.feed(contract.waiting);
    assert.equal(waiting.accept(progressFact('first')), 'needs-input', 'a wait outlives progress');
    waiting.interpreter.clearOutcomeState();
    assert.equal(waiting.accept(progressFact('second')), 'busy');
  });

  test(`${agent}: interpreters of two runs keep their waits apart`, () => {
    const first = observe(contract.adapter),
      second = observe(contract.adapter);
    first.feed(contract.waiting);
    second.feed(contract.busy);
    assert.equal(second.accept(progressFact('progress')), 'busy');
    assert.equal(first.accept(progressFact('progress')), 'needs-input');
  });
}
