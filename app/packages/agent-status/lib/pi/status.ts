import { join } from 'node:path';
import { insertArgumentsBeforeOptionsEnd } from '../../../../shared/panel-types';
import type { ProcessingState } from '../../processing-state';
import type { Outcome, Payload, StatusAdapter, StatusInterpreter } from '../adapter';

interface Evidence {
  stopReason?: string;
  waiting?: boolean;
  state?: ProcessingState;
  stateBeforeCompaction?: ProcessingState;
  compactionFailed?: boolean;
}

class PiInterpreter implements StatusInterpreter {
  private evidence: Evidence = {};
  private currentSessionId: string | undefined;

  private recordStopReason(reason: unknown) {
    if (typeof reason === 'string') this.evidence.stopReason = reason;
    else delete this.evidence.stopReason;
  }
  interpretFact(event: Payload): Outcome {
    if (typeof event.sessionId === 'string' && event.sessionId) this.currentSessionId = event.sessionId;
    switch (event.type) {
      case 'session_start':
      case 'session_switch':
      case 'session_fork':
      case 'session_tree':
        delete this.evidence.stopReason;
        delete this.evidence.stateBeforeCompaction;
        delete this.evidence.compactionFailed;
        this.evidence.state = event.isIdle === false || event.hasPendingMessages === true ? 'busy' : 'ready';
        break;
      case 'agent_start':
      case 'auto_retry_start':
        delete this.evidence.stopReason;
        delete this.evidence.compactionFailed;
        delete this.evidence.stateBeforeCompaction;
        this.evidence.state = 'busy';
        break;
      case 'ui_prompt_start':
        this.evidence.waiting = true;
        break;
      case 'ui_prompt_end':
        this.evidence.waiting = false;
        if (event.isIdle !== true || event.hasPendingMessages === true) this.evidence.state = 'busy';
        break;
      case 'tool_execution_start':
      case 'tool_execution_update':
      case 'tool_execution_end':
      case 'auto_compaction_start':
      case 'auto_compaction_end':
      case 'auto_retry_end':
        this.evidence.state = 'busy';
        break;
      case 'session_before_compact':
        this.evidence.stateBeforeCompaction ??= this.evidence.state ?? 'error';
        this.evidence.state = 'busy';
        break;
      case 'session_compact':
      case 'session_compact_failed':
        this.evidence.compactionFailed = event.type === 'session_compact_failed' && event.aborted !== true;
        if (
          event.reason === 'manual' &&
          event.isIdle === true &&
          event.hasPendingMessages === false &&
          event.willRetry === false
        ) {
          this.evidence.state = this.evidence.compactionFailed
            ? 'error'
            : (this.evidence.stateBeforeCompaction ?? this.evidence.state ?? 'error');
          delete this.evidence.stateBeforeCompaction;
        } else this.evidence.state = 'busy';
        if (event.reason !== 'manual') delete this.evidence.stateBeforeCompaction;
        break;
      case 'message_end': {
        const message = event.message;
        if (message && typeof message === 'object' && 'role' in message && message.role === 'assistant') {
          this.recordStopReason('stopReason' in message ? message.stopReason : undefined);
          delete this.evidence.compactionFailed;
        }
        return 'keep';
      }
      case 'agent_settled': {
        if (event.isIdle === false || event.hasPendingMessages === true) {
          this.evidence.state = 'busy';
          break;
        }
        const stopReason = this.evidence.stopReason;
        delete this.evidence.stopReason;
        delete this.evidence.stateBeforeCompaction;
        const interrupted = event.aborted === true || stopReason === 'aborted';
        if (interrupted)
          this.evidence.state = event.isIdle === true && event.hasPendingMessages === false ? 'ready' : 'error';
        else if (this.evidence.compactionFailed) this.evidence.state = 'error';
        else this.evidence.state = stopReason === 'stop' ? 'done' : 'error';
        break;
      }
      case 'agent_end':
        if ('finalStopReason' in event) this.recordStopReason(event.finalStopReason);
        return 'keep';
      case 'turn_start':
      case 'turn_end':
      case 'message_start':
      case 'message_update':
        return 'keep';
      case 'session_shutdown':
        this.currentSessionId = undefined;
        return 'error';
      default:
        return 'error';
    }
    return this.evidence.waiting ? 'needs-input' : (this.evidence.state ?? 'error');
  }

  clearOutcomeState() {
    this.evidence = {};
  }

  findSessionId() {
    return this.currentSessionId;
  }
}

export const piStatusAdapter: StatusAdapter = {
  async addStatusReporter({ command }) {
    return {
      command: {
        ...command,
        args: insertArgumentsBeforeOptionsEnd(command.args, ['--extension', join(__dirname, 'pi-reporter.mjs')]),
      },
    };
  },
  createInterpreter: () => new PiInterpreter(),
};
