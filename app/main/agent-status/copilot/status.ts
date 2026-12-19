import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { insertBeforeOptionsEnd } from '../../../packages/panel-types/contract';
import {
  buildReporterCommand,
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

async function addStatusReporter({ command, resourceDirectory }: Launch): Promise<PreparedLaunch> {
  const plugin = await mkdtemp(join(resolve(resourceDirectory), 'copilot-status-'));
  const cleanup = () => rm(plugin, { recursive: true, force: true });
  try {
    const hooks = Object.fromEntries(
      events.map(event => [
        event,
        [{ type: 'command', bash: buildReporterCommand('copilot-reporter.cjs', event), timeoutSec: 3 }],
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
  return { command: { ...command, args: insertBeforeOptionsEnd(command.args, ['--plugin-dir', plugin]) }, cleanup };
}

const inputRequests = new Set(['permission_prompt', 'elicitation_dialog']);

const switchesCurrentSession = (fact: Payload) =>
  fact.event === 'sessionStart' || (fact.event === 'userPromptSubmitted' && fact.systemNotification !== true);

class CopilotInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;

  interpretFact(fact: Payload): Outcome {
    if (!events.includes(String(fact.event))) return 'error';
    if (fact.fromSubAgent === true) return 'discard';
    const session = fact.sessionId;
    if (typeof session !== 'string' || !session) return 'error';
    if (switchesCurrentSession(fact)) this.currentSession = session;
    if (session !== this.currentSession) return 'discard';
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
        this.currentSession = undefined;
        return 'keep';
      default:
        return 'error';
    }
  }

  clearOutcomeState() {}

  findSessionId() {
    return this.currentSession;
  }
}

export const copilotStatusAdapter: StatusAdapter = {
  addStatusReporter,
  createInterpreter: () => new CopilotInterpreter(),
};
