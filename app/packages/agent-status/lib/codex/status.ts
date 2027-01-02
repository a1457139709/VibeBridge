import { parse } from 'smol-toml';
import type { LaunchCommand } from '#packages/panel-types/index';
import {
  buildReporterCommand,
  type Outcome,
  type Payload,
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
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'Interrupt',
];

function toInlineToml(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toInlineToml).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .map(([key, item]) => `${JSON.stringify(key)}=${toInlineToml(item)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

const attachedConfigPrefixes = ['--config=', '-c=', '-c'];

function addReporterHooksAndDisableDaemon(command: LaunchCommand): LaunchCommand {
  const hooks: Record<string, unknown> = {};
  const boundary = command.args.indexOf('--');
  const args = command.args.slice(0, boundary < 0 ? undefined : boundary);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    let override: string | undefined;
    if (arg === '-c' || arg === '--config') {
      index++;
      override = args[index];
    } else {
      const prefix = attachedConfigPrefixes.find(candidate => arg.startsWith(candidate));
      override = prefix === undefined ? undefined : arg.slice(prefix.length);
    }
    if (!override || !/^\s*["']?hooks(?:["']?\s*[.=])/.test(override)) continue;
    const overrideHooks = parse(override).hooks;
    if (!overrideHooks || typeof overrideHooks !== 'object' || Array.isArray(overrideHooks))
      throw new Error('Invalid Codex hook override');
    Object.assign(hooks, overrideHooks);
  }
  const reporterCommand = buildReporterCommand('codex-reporter.cjs');
  const addedArgs = events.flatMap(event => {
    const existingHandlers = hooks[event] ?? [];
    if (!Array.isArray(existingHandlers)) throw new Error('Invalid Codex hook handlers');
    return [
      '-c',
      `hooks.${event}=${toInlineToml([...existingHandlers, { hooks: [{ type: 'command', command: reporterCommand, timeout: 3 }] }])}`,
    ];
  });
  addedArgs.push('-c', 'features.daemon_auto_start=false');
  return { ...command, args: [...args, ...addedArgs, ...(boundary < 0 ? [] : command.args.slice(boundary))] };
}

class CodexInterpreter implements StatusInterpreter {
  private currentSessionId: string | undefined;
  private endedSessionIds = new Set<string>();
  private currentTurnId: string | undefined;
  private oldTurnIds = new Set<string>();
  private seenEventKeys = new Set<string>();
  private waits = new Set<string>();
  private unansweredAsyncQuestion = false;

  interpretFact(event: Payload): Outcome {
    if (event.agent_id || event.hook_event_name === 'SubagentStart' || event.hook_event_name === 'SubagentStop')
      return 'discard';
    const sessionId = event.session_id;
    if (typeof sessionId !== 'string' || !sessionId) return 'error';
    const admittedEvent = this.admitEvent(event, sessionId);
    return admittedEvent ? this.classifyAndTrackWaits(admittedEvent) : 'discard';
  }

  clearOutcomeState() {
    this.waits.clear();
    this.unansweredAsyncQuestion = false;
  }

  findSessionId() {
    return this.currentSessionId;
  }

  private admitEvent(event: Payload, sessionId: string): Payload | undefined {
    const name = event.hook_event_name;
    if (name === 'SessionStart') {
      if (this.currentSessionId !== sessionId) {
        if (this.currentSessionId) this.endedSessionIds.add(this.currentSessionId);
        this.currentSessionId = sessionId;
        this.endedSessionIds.delete(sessionId);
        this.currentTurnId = undefined;
        this.oldTurnIds.clear();
        this.seenEventKeys.clear();
      }
      return event;
    }
    if (this.endedSessionIds.has(sessionId) || (this.currentSessionId && this.currentSessionId !== sessionId)) return;
    this.currentSessionId ??= sessionId;
    if (name === 'SessionEnd') {
      this.endedSessionIds.add(sessionId);
      this.currentSessionId = undefined;
      this.currentTurnId = undefined;
      return event;
    }
    const turnId = typeof event.turn_id === 'string' ? event.turn_id : undefined;
    if (turnId) {
      if (this.oldTurnIds.has(turnId)) return;
      if (this.currentTurnId !== turnId) {
        if (this.currentTurnId) this.oldTurnIds.add(this.currentTurnId);
        this.currentTurnId = turnId;
        this.waits.clear();
      }
      const toolUseId = typeof event.tool_use_id === 'string' ? event.tool_use_id : undefined;
      if (toolUseId) {
        const key = JSON.stringify([sessionId, turnId, name, toolUseId]);
        if (this.seenEventKeys.has(key)) return;
        this.seenEventKeys.add(key);
      }
    }
    return event;
  }

  private classifyAndTrackWaits(event: Payload): Transition {
    const name = event.hook_event_name;
    const toolUseId = typeof event.tool_use_id === 'string' ? event.tool_use_id : '';
    const interrupted = name === 'Interrupt' && typeof event.turn_id === 'string' && event.turn_id !== '';
    if (name === 'PermissionRequest' || (name === 'PreToolUse' && event.tool_name === 'request_user_input')) {
      this.waits.add(toolUseId || (name === 'PreToolUse' ? 'request_user_input' : ''));
      return 'needs-input';
    }
    if (name === 'PostToolUse') {
      if (toolUseId) this.waits.delete(toolUseId);
      else if (event.tool_name === 'request_user_input') this.waits.delete('request_user_input');
    }
    const answered =
      name === 'UserPromptSubmit' || (name === 'SessionStart' && event.source !== 'compact') || interrupted;
    if (answered || name === 'Stop') this.waits.clear();
    if (answered) this.unansweredAsyncQuestion = false;
    if (name === 'PreToolUse' && event.tool_name === 'request_user_input_async') this.unansweredAsyncQuestion = true;
    const waiting = this.waits.size > 0 || this.unansweredAsyncQuestion;
    if (
      waiting &&
      (['PreToolUse', 'PostToolUse', 'PreCompact', 'PostCompact', 'Stop'].includes(String(name)) ||
        (name === 'SessionStart' && event.source === 'compact'))
    )
      return 'needs-input';
    switch (name) {
      case 'SessionStart':
        if (event.source === 'compact') return 'busy';
        return ['startup', 'resume', 'clear', 'fork'].includes(String(event.source)) ? 'ready' : 'error';
      case 'UserPromptSubmit':
      case 'PostToolUse':
      case 'PreCompact':
      case 'PostCompact':
        return 'busy';
      case 'PreToolUse':
        return 'busy';
      case 'Stop':
        return 'done';
      case 'Interrupt':
        return interrupted ? 'ready' : 'keep';
      case 'SessionEnd':
      case 'SubagentStart':
      case 'SubagentStop':
        return 'keep';
      default:
        return 'error';
    }
  }
}

export const codexStatusAdapter: StatusAdapter = {
  async addStatusReporter({ command }) {
    return { command: addReporterHooksAndDisableDaemon(command) };
  },
  createInterpreter: () => new CodexInterpreter(),
};
