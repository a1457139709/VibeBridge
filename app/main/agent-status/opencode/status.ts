import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse, type ParseError } from 'jsonc-parser/lib/esm/main.js';
import { findErrorCode } from '../../../shared/caught-error';
import type { ProcessingState } from '../../../shared/processing-status';
import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

interface Wait {
  kind: 'permission' | 'form';
  sessionID: string;
}

const toNonEmptyString = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

class OpenCodeInterpreter implements StatusInterpreter {
  private currentSessionId: string | undefined;
  private state: ProcessingState | undefined;
  private waitsById = new Map<string, Wait>();

  interpretFact(fact: Payload): Outcome {
    if (fact.type === 'session.current') return this.interpretCurrentSessionFact(fact);
    const sessionID = toNonEmptyString(fact.sessionID);
    if (!sessionID) return 'error';
    switch (fact.type) {
      case 'session.execution.started':
        this.state = 'busy';
        break;
      case 'session.execution.succeeded':
        this.clearPermissionWaits(sessionID);
        if (sessionID !== fact.currentSessionID) break;
        if (typeof fact.hasRunningSpawnedTask !== 'boolean') return 'error';
        this.state = fact.hasRunningSpawnedTask ? 'busy' : 'done';
        break;
      case 'session.execution.interrupted':
        this.clearPermissionWaits(sessionID);
        if (fact.reason !== 'user') return 'error';
        if (sessionID !== fact.currentSessionID) break;
        if (typeof fact.hasRunningSpawnedTask !== 'boolean') return 'error';
        this.state = fact.hasRunningSpawnedTask ? 'busy' : 'ready';
        break;
      case 'session.execution.failed':
        return 'error';
      case 'permission.asked':
      case 'form.created': {
        const waitID = toNonEmptyString(fact.waitID);
        if (!waitID) return 'error';
        this.waitsById.set(waitID, { kind: fact.type === 'permission.asked' ? 'permission' : 'form', sessionID });
        this.state = 'busy';
        break;
      }
      case 'permission.replied':
      case 'form.replied':
      case 'form.cancelled': {
        const waitID = toNonEmptyString(fact.waitID);
        if (!waitID) return 'error';
        if (!this.waitsById.delete(waitID)) return 'keep';
        break;
      }
      default:
        return 'error';
    }
    return this.deriveOutcome();
  }

  clearOutcomeState() {
    this.state = undefined;
    this.waitsById.clear();
  }

  findSessionId() {
    return this.currentSessionId;
  }

  private interpretCurrentSessionFact(fact: Payload): Outcome {
    if (fact.currentSessionID === null) {
      this.currentSessionId = undefined;
      this.waitsById.clear();
      this.state = 'ready';
      return this.deriveOutcome();
    }
    const sessionID = toNonEmptyString(fact.currentSessionID);
    if (!sessionID || (fact.status !== 'idle' && fact.status !== 'running')) return 'error';
    if (sessionID !== this.currentSessionId) this.waitsById.clear();
    this.currentSessionId = sessionID;
    this.state = fact.status === 'running' ? 'busy' : 'ready';
    return this.deriveOutcome();
  }

  private clearPermissionWaits(sessionID: string) {
    for (const [id, wait] of this.waitsById)
      if (wait.kind === 'permission' && wait.sessionID === sessionID) this.waitsById.delete(id);
  }

  private deriveOutcome(): Outcome {
    if (this.state === 'busy' && this.waitsById.size) return 'needs-input';
    return this.state ?? 'error';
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

const readConfigDirectory = () =>
  process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode');

async function readCliConfiguration() {
  try {
    return parseConfiguration(await readFile(join(readConfigDirectory(), 'cli.json'), 'utf8'));
  } catch (error) {
    if (findErrorCode(error) === 'ENOENT') return {};
    throw error;
  }
}

async function addStatusReporter({ command }: Launch): Promise<PreparedLaunch> {
  const userConfigurationText = process.env.OPENCODE_CLI_CONFIG_CONTENT;
  const userConfiguration = userConfigurationText ? parseConfiguration(userConfigurationText) : {};
  const existingPlugins =
    'plugins' in userConfiguration ? userConfiguration.plugins : ((await readCliConfiguration()).plugins ?? []);
  if (!Array.isArray(existingPlugins)) throw new Error('Invalid OpenCode plugins');
  const content = JSON.stringify({
    ...userConfiguration,
    plugins: [...existingPlugins, join(__dirname, 'opencode-reporter')],
  });
  if (content.length > maxEnvironmentValueLength) throw new Error('OpenCode CLI configuration too long');
  return { command, extraEnvironment: { OPENCODE_CLI_CONFIG_CONTENT: content } };
}

const maxEnvironmentValueLength = 32_767;

export const openCodeStatusAdapter: StatusAdapter = {
  addStatusReporter,
  createInterpreter: () => new OpenCodeInterpreter(),
};
