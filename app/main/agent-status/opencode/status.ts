import { join } from 'node:path';
import type { ProcessingState } from '../../../shared/processing-status';
import type { Outcome, Payload, StatusAdapter, StatusInterpreter } from '../adapter';

interface Wait {
  kind: 'permission' | 'form';
  sessionID: string;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

class OpenCodeInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;
  private state: ProcessingState | undefined;
  private waits = new Map<string, Wait>();

  accept(fact: Payload): Outcome {
    if (fact.type === 'session.current') return this.acceptCurrentSession(fact);
    const sessionID = text(fact.sessionID);
    if (!sessionID) return 'error';
    switch (fact.type) {
      case 'session.execution.started':
        this.state = 'busy';
        break;
      case 'session.execution.succeeded':
        this.clearPermissions(sessionID);
        if (sessionID !== fact.currentSessionID) break;
        if (typeof fact.spawnedTaskRunning !== 'boolean') return 'error';
        this.state = fact.spawnedTaskRunning ? 'busy' : 'done';
        break;
      case 'session.execution.interrupted':
        this.clearPermissions(sessionID);
        if (fact.reason !== 'user' || typeof fact.spawnedTaskRunning !== 'boolean') return 'error';
        this.state = fact.spawnedTaskRunning ? 'busy' : 'ready';
        break;
      case 'session.execution.failed':
        return 'error';
      case 'permission.asked':
      case 'form.created': {
        const id = text(fact.type === 'permission.asked' ? fact.requestID : fact.formID);
        if (!id) return 'error';
        this.waits.set(id, { kind: fact.type === 'permission.asked' ? 'permission' : 'form', sessionID });
        this.state = 'busy';
        break;
      }
      case 'permission.replied':
      case 'form.replied':
      case 'form.cancelled': {
        const id = text(fact.type === 'permission.replied' ? fact.requestID : fact.formID);
        if (!id) return 'error';
        if (!this.waits.delete(id)) return 'keep';
        break;
      }
      default:
        return 'error';
    }
    return this.shown();
  }

  discardEvidence() {
    this.state = undefined;
    this.waits.clear();
  }

  sessionId() {
    return this.currentSession;
  }

  private acceptCurrentSession(fact: Payload): Outcome {
    if (fact.currentSessionID === null) {
      this.currentSession = undefined;
      this.state = 'ready';
      return this.shown();
    }
    const sessionID = text(fact.currentSessionID);
    if (!sessionID || (fact.status !== 'idle' && fact.status !== 'running')) return 'error';
    this.currentSession = sessionID;
    this.state = fact.status === 'running' ? 'busy' : 'ready';
    return this.shown();
  }

  private clearPermissions(sessionID: string) {
    for (const [id, wait] of this.waits)
      if (wait.kind === 'permission' && wait.sessionID === sessionID) this.waits.delete(id);
  }

  private shown(): Outcome {
    if (this.state === 'busy' && this.waits.size) return 'needs-input';
    return this.state ?? 'error';
  }
}

export const openCodeStatusAdapter: StatusAdapter = {
  async prepare({ command }) {
    return {
      command,
      environment: { OPENCODE_CLI_CONFIG_CONTENT: JSON.stringify({ plugins: [join(__dirname, 'opencode-reporter')] }) },
    };
  },
  createInterpreter: () => new OpenCodeInterpreter(),
};
