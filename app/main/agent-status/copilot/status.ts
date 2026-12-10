import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  reporterCommand,
  type Launch,
  type Outcome,
  type Payload,
  type PreparedLaunch,
  type StatusAdapter,
  type StatusInterpreter,
} from '../adapter';

const events = [
  'sessionStart',
  'sessionEnd',
  'userPromptSubmitted',
  'postToolUse',
  'postToolUseFailure',
  'notification',
  'agentStop',
  'errorOccurred',
];

async function prepare({ command, resourceDirectory }: Launch): Promise<PreparedLaunch> {
  const plugin = await mkdtemp(join(resolve(resourceDirectory), 'copilot-status-'));
  const cleanup = () => rm(plugin, { recursive: true, force: true });
  try {
    const hooks = Object.fromEntries(
      events.map(event => [
        event,
        [{ type: 'command', bash: reporterCommand('copilot-reporter.cjs', event), timeoutSec: 3 }],
      ]),
    );
    await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ name: 'vibebridge-status' }), {
      mode: 0o600,
      flag: 'wx',
    });
    await writeFile(join(plugin, 'hooks.json'), JSON.stringify({ version: 1, hooks }), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    await cleanup();
    throw error;
  }
  const boundary = command.args.includes('--') ? command.args.indexOf('--') : command.args.length;
  return {
    command: {
      ...command,
      args: [...command.args.slice(0, boundary), '--plugin-dir', plugin, ...command.args.slice(boundary)],
    },
    cleanup,
  };
}

const inputRequests = new Set(['permission_prompt', 'elicitation_dialog']);

const followsSession = (fact: Payload) =>
  fact.event === 'sessionStart' || (fact.event === 'userPromptSubmitted' && fact.systemNotification !== true);

class CopilotInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;
  private endedSessions = new Set<string>();

  accept(fact: Payload): Outcome {
    if (!events.includes(String(fact.event))) return 'error';
    if (fact.parentAgent === true) return 'discard';
    const session = fact.sessionId;
    if (typeof session !== 'string' || !session) return 'error';
    if (followsSession(fact)) {
      this.currentSession = session;
      this.endedSessions.delete(session);
    }
    if (session !== this.currentSession || this.endedSessions.has(session)) return 'discard';
    switch (fact.event) {
      case 'sessionStart':
        return 'ready';
      case 'userPromptSubmitted':
      case 'postToolUse':
      case 'postToolUseFailure':
        return 'busy';
      case 'notification':
        return inputRequests.has(String(fact.notification_type)) ? 'needs-input' : 'keep';
      case 'agentStop':
        return 'done';
      case 'sessionEnd':
        this.endedSessions.add(session);
        return 'keep';
      default:
        return 'error';
    }
  }

  discardEvidence() {}

  sessionId() {
    return this.currentSession;
  }
}

export const copilotStatusAdapter: StatusAdapter = { prepare, createInterpreter: () => new CopilotInterpreter() };
