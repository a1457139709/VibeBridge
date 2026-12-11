import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

const prepare = async ({ command }: Launch): Promise<PreparedLaunch> => ({ command });

class AntigravityInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;

  accept(fact: Payload): Outcome {
    switch (fact.event) {
      case 'SessionStart':
        if (typeof fact.conversationId !== 'string' || !fact.conversationId) return 'error';
        this.currentSession = fact.conversationId;
        return 'keep';
      case 'PreInvocation':
      case 'PostToolUse':
        return 'busy';
      case 'Stop':
        if (fact.terminationReason === 'ERROR') return 'error';
        return fact.fullyIdle === true ? 'done' : 'busy';
      default:
        return 'error';
    }
  }

  discardEvidence() {}

  sessionId() {
    return this.currentSession;
  }
}

export const antigravityStatusAdapter: StatusAdapter = {
  prepare,
  createInterpreter: () => new AntigravityInterpreter(),
};
