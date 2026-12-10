import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse, type ParseError } from 'jsonc-parser/lib/esm/main.js';
import { errorCode } from '../../../shared/caught-error';
import type { ProcessingState } from '../../../shared/processing-status';
import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

interface Wait {
  kind: 'permission' | 'form';
  sessionID: string;
}

const nonEmptyString = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

class OpenCodeInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;
  private stateBesideWaits: ProcessingState | undefined;
  private waits = new Map<string, Wait>();

  accept(fact: Payload): Outcome {
    if (fact.type === 'session.current') return this.acceptCurrentSession(fact);
    const sessionID = nonEmptyString(fact.sessionID);
    if (!sessionID) return 'error';
    switch (fact.type) {
      case 'session.execution.started':
        this.stateBesideWaits = 'busy';
        break;
      case 'session.execution.succeeded':
        this.clearPermissions(sessionID);
        if (sessionID !== fact.currentSessionID) break;
        if (typeof fact.spawnedTaskRunning !== 'boolean') return 'error';
        this.stateBesideWaits = fact.spawnedTaskRunning ? 'busy' : 'done';
        break;
      case 'session.execution.interrupted':
        this.clearPermissions(sessionID);
        if (fact.reason !== 'user') return 'error';
        if (sessionID !== fact.currentSessionID) break;
        if (typeof fact.spawnedTaskRunning !== 'boolean') return 'error';
        this.stateBesideWaits = fact.spawnedTaskRunning ? 'busy' : 'ready';
        break;
      case 'session.execution.failed':
        return 'error';
      case 'permission.asked':
      case 'form.created': {
        const waitID = nonEmptyString(fact.waitID);
        if (!waitID) return 'error';
        this.waits.set(waitID, { kind: fact.type === 'permission.asked' ? 'permission' : 'form', sessionID });
        this.stateBesideWaits = 'busy';
        break;
      }
      case 'permission.replied':
      case 'form.replied':
      case 'form.cancelled': {
        const waitID = nonEmptyString(fact.waitID);
        if (!waitID) return 'error';
        if (!this.waits.delete(waitID)) return 'keep';
        break;
      }
      default:
        return 'error';
    }
    return this.projection();
  }

  discardEvidence() {
    this.stateBesideWaits = undefined;
    this.waits.clear();
  }

  sessionId() {
    return this.currentSession;
  }

  private acceptCurrentSession(fact: Payload): Outcome {
    if (fact.currentSessionID === null) {
      this.currentSession = undefined;
      this.waits.clear();
      this.stateBesideWaits = 'ready';
      return this.projection();
    }
    const sessionID = nonEmptyString(fact.currentSessionID);
    if (!sessionID || (fact.status !== 'idle' && fact.status !== 'running')) return 'error';
    if (sessionID !== this.currentSession) this.waits.clear();
    this.currentSession = sessionID;
    this.stateBesideWaits = fact.status === 'running' ? 'busy' : 'ready';
    return this.projection();
  }

  private clearPermissions(sessionID: string) {
    for (const [id, wait] of this.waits)
      if (wait.kind === 'permission' && wait.sessionID === sessionID) this.waits.delete(id);
  }

  private projection(): Outcome {
    if (this.stateBesideWaits === 'busy' && this.waits.size) return 'needs-input';
    return this.stateBesideWaits ?? 'error';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function parseConfiguration(text: string) {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length || !isRecord(value)) throw new Error('Invalid OpenCode CLI configuration');
  return value;
}

const configDirectory = () =>
  process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode');

async function readCliJson() {
  try {
    return parseConfiguration(await readFile(join(configDirectory(), 'cli.json'), 'utf8'));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return {};
    throw error;
  }
}

async function prepare({ command }: Launch): Promise<PreparedLaunch> {
  const variable = process.env.OPENCODE_CLI_CONFIG_CONTENT;
  const userConfiguration = variable ? parseConfiguration(variable) : {};
  const existing = 'plugins' in userConfiguration ? userConfiguration.plugins : ((await readCliJson()).plugins ?? []);
  if (!Array.isArray(existing)) throw new Error('Invalid OpenCode plugins');
  const content = JSON.stringify({
    ...userConfiguration,
    plugins: [...existing, join(__dirname, 'opencode-reporter')],
  });
  if (content.length > longestEnvironmentValue) throw new Error('OpenCode CLI configuration too long');
  return { command, extraEnvironment: { OPENCODE_CLI_CONFIG_CONTENT: content } };
}

const longestEnvironmentValue = 32_767;

export const openCodeStatusAdapter: StatusAdapter = {
  prepare,
  createInterpreter: () => new OpenCodeInterpreter(),
};
