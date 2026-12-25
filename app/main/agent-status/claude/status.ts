import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  buildReporterCommand,
  type Launch,
  type Outcome,
  type Payload,
  type PreparedLaunch,
  type StatusAdapter,
  type StatusInterpreter,
  type Transition,
} from '../adapter';

const events = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'Elicitation',
  'ElicitationResult',
];

async function addStatusReporter({ command, directory, resourceDirectory }: Launch): Promise<PreparedLaunch> {
  const boundary = command.args.indexOf('--');
  const args = command.args.slice(0, boundary < 0 ? undefined : boundary);
  let settings: Record<string, unknown> = {};
  let givenSettingsArg: string | undefined;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--settings') {
      givenSettingsArg = args[++index];
      if (!givenSettingsArg) throw new Error('Missing Claude settings');
    } else if (args[index].startsWith('--settings=')) givenSettingsArg = args[index].slice(11);
  }
  if (givenSettingsArg !== undefined) {
    settings = JSON.parse(
      givenSettingsArg.trimStart().startsWith('{')
        ? givenSettingsArg
        : await readFile(resolve(directory, givenSettingsArg), 'utf8'),
    );
    if (!settings || typeof settings !== 'object' || Array.isArray(settings))
      throw new Error('Invalid Claude settings');
  }
  const existingHooks = settings.hooks ?? {};
  if (typeof existingHooks !== 'object' || Array.isArray(existingHooks)) throw new Error('Invalid Claude hooks');
  const hooks: Record<string, unknown> = { ...existingHooks };
  const reporterCommand = buildReporterCommand('claude-reporter.cjs');
  for (const event of events) {
    const handlers = hooks[event] ?? [];
    if (!Array.isArray(handlers)) throw new Error('Invalid Claude hook handlers');
    hooks[event] = [...handlers, { hooks: [{ type: 'command', command: reporterCommand, timeout: 3 }] }];
  }
  const settingsJson = JSON.stringify({ ...settings, hooks });
  let settingsArg = settingsJson;
  let cleanup: (() => Promise<void>) | undefined;
  if (givenSettingsArg !== undefined && !givenSettingsArg.trimStart().startsWith('{')) {
    const temporaryDirectory = await mkdtemp(join(resolve(resourceDirectory), 'claude-status-'));
    cleanup = () => rm(temporaryDirectory, { recursive: true, force: true });
    try {
      const file = join(temporaryDirectory, 'settings.json');
      await writeFile(file, settingsJson, { mode: 0o600, flag: 'wx' });
      settingsArg = file;
    } catch (error) {
      await cleanup();
      throw error;
    }
  }
  return {
    command: {
      ...command,
      args: [...args, '--settings', settingsArg, ...(boundary < 0 ? [] : command.args.slice(boundary))],
    },
    cleanup,
  };
}

class ClaudeInterpreter implements StatusInterpreter {
  private currentSessionId: string | undefined;
  private sessionStartPromptId: string | undefined;
  private endedSessionIds = new Set<string>();
  private promptId: string | undefined;
  private oldPromptIds = new Set<string>();
  private seenEventKeys = new Set<string>();
  private completedToolKeys = new Set<string>();
  private activeToolInputHashesById = new Map<string, unknown>();
  private questions = new Set<string>();
  private permissions = new Set<string>();
  private elicitations = new Set<string>();

  interpretFact(event: Payload): Outcome {
    if (event.agent_id || event.hook_event_name === 'SubagentStart' || event.hook_event_name === 'SubagentStop')
      return 'discard';
    const sessionId = event.session_id;
    if (typeof sessionId !== 'string' || !sessionId) return 'error';
    const admittedEvent = this.admitEvent(event, sessionId);
    return admittedEvent ? this.classifyAndTrackWaits(admittedEvent) : 'discard';
  }

  clearOutcomeState() {
    this.clearWaits();
    this.activeToolInputHashesById.clear();
  }

  findSessionId() {
    return this.currentSessionId;
  }

  private clearWaits() {
    this.questions.clear();
    this.permissions.clear();
    this.elicitations.clear();
  }

  private admitEvent(event: Payload, sessionId: string): Payload | undefined {
    const name = event.hook_event_name;
    if (name === 'SessionStart') {
      if (this.endedSessionIds.has(sessionId) && event.source !== 'resume') return;
      if (this.currentSessionId !== sessionId) {
        if (this.currentSessionId) this.endedSessionIds.add(this.currentSessionId);
        this.currentSessionId = sessionId;
        this.endedSessionIds.delete(sessionId);
        this.promptId = undefined;
        this.oldPromptIds.clear();
        this.seenEventKeys.clear();
        this.completedToolKeys.clear();
        this.activeToolInputHashesById.clear();
      }
      if (event.source !== 'compact')
        this.sessionStartPromptId = typeof event.prompt_id === 'string' ? event.prompt_id : undefined;
      return event;
    }
    if (this.endedSessionIds.has(sessionId) || (this.currentSessionId && this.currentSessionId !== sessionId)) return;
    this.currentSessionId ??= sessionId;
    if (name === 'SessionEnd') {
      if (this.sessionStartPromptId !== undefined && event.prompt_id === this.sessionStartPromptId) return event;
      this.endedSessionIds.add(sessionId);
      this.currentSessionId = undefined;
      this.sessionStartPromptId = undefined;
      return event;
    }
    const promptId = typeof event.prompt_id === 'string' ? event.prompt_id : undefined;
    if (promptId) {
      if (this.oldPromptIds.has(promptId)) return;
      if (this.promptId && this.promptId !== promptId) {
        if (name !== 'UserPromptSubmit') return;
        this.oldPromptIds.add(this.promptId);
      }
      this.promptId = promptId;
    }
    if (name === 'UserPromptSubmit' && promptId) {
      const key = JSON.stringify([sessionId, name, promptId]);
      if (this.seenEventKeys.has(key)) return;
      this.seenEventKeys.add(key);
    }
    if (
      (name === 'Elicitation' || name === 'ElicitationResult') &&
      typeof event.elicitation_id === 'string' &&
      event.elicitation_id
    ) {
      const identity = [sessionId, event.mcp_server_name, event.elicitation_id];
      const key = JSON.stringify([name, ...identity]);
      if (
        this.seenEventKeys.has(key) ||
        (name === 'Elicitation' && this.seenEventKeys.has(JSON.stringify(['ElicitationResult', ...identity])))
      )
        return;
      this.seenEventKeys.add(key);
    }
    if (typeof event.tool_use_id === 'string' && event.tool_use_id) {
      const toolKey = JSON.stringify([sessionId, event.tool_use_id]);
      const key = JSON.stringify([sessionId, name, event.tool_use_id]);
      if (this.seenEventKeys.has(key) || (name === 'PreToolUse' && this.completedToolKeys.has(toolKey))) return;
      this.seenEventKeys.add(key);
      if (name === 'PreToolUse') this.activeToolInputHashesById.set(event.tool_use_id, event.tool_input_hash);
      if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
        this.completedToolKeys.add(toolKey);
        this.activeToolInputHashesById.delete(event.tool_use_id);
      }
    }
    if (name === 'UserPromptSubmit' || name === 'Stop' || name === 'StopFailure')
      this.activeToolInputHashesById.clear();
    if (name === 'PermissionRequest' && !event.tool_use_id) {
      const candidates =
        typeof event.tool_input_hash === 'string'
          ? [...this.activeToolInputHashesById].filter(([, hash]) => hash === event.tool_input_hash)
          : [];
      const { tool_input_hash: _hash, ...unidentifiedEvent } = event;
      return candidates.length === 1 ? { ...unidentifiedEvent, tool_use_id: candidates[0][0] } : unidentifiedEvent;
    }
    return event;
  }

  private classifyAndTrackWaits(event: Payload): Transition {
    const name = event.hook_event_name;
    const toolUseId = typeof event.tool_use_id === 'string' ? event.tool_use_id : '';
    let permissionKey = '?';
    if (toolUseId) permissionKey = `id:${toolUseId}`;
    else if (typeof event.tool_input_hash === 'string') permissionKey = `input:${event.tool_input_hash}`;
    const elicitationKey = JSON.stringify([event.mcp_server_name ?? '', event.elicitation_id ?? '']);
    if (
      ['UserPromptSubmit', 'Stop', 'StopFailure'].includes(String(name)) ||
      (name === 'SessionStart' && event.source !== 'compact')
    ) {
      this.clearWaits();
    }
    if (name === 'PreToolUse' && event.tool_name === 'AskUserQuestion') this.questions.add(toolUseId);
    if (name === 'PermissionRequest') this.permissions.add(permissionKey);
    if (name === 'Elicitation') this.elicitations.add(elicitationKey);
    if (name === 'ElicitationResult') this.elicitations.delete(elicitationKey);
    if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
      if (toolUseId || event.tool_name === 'AskUserQuestion') this.questions.delete(toolUseId);
      if (toolUseId) this.permissions.delete(`id:${toolUseId}`);
      if (typeof event.tool_input_hash === 'string') this.permissions.delete(`input:${event.tool_input_hash}`);
    }
    const waiting = !!(this.questions.size || this.permissions.size || this.elicitations.size);
    switch (name) {
      case 'SessionStart':
        if (event.source !== 'compact') return 'ready';
        return waiting ? 'needs-input' : 'busy';
      case 'PreToolUse':
      case 'PostToolUse':
      case 'PostToolUseFailure':
      case 'UserPromptSubmit':
      case 'PermissionRequest':
      case 'Elicitation':
      case 'ElicitationResult':
      case 'PreCompact':
      case 'PostCompact':
        return waiting ? 'needs-input' : 'busy';
      case 'Stop':
        return Array.isArray(event.background_tasks) && event.background_tasks.some(task => task?.status === 'running')
          ? 'busy'
          : 'done';
      case 'StopFailure':
        return 'error';
      case 'SessionEnd':
      case 'SubagentStart':
      case 'SubagentStop':
        return 'keep';
      default:
        return 'error';
    }
  }
}

export const claudeStatusAdapter: StatusAdapter = {
  addStatusReporter,
  createInterpreter: () => new ClaudeInterpreter(),
};
