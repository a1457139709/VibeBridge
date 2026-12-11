import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

const prepare = async ({ command }: Launch): Promise<PreparedLaunch> => ({ command });

const fromSubAgent = (fact: Payload) =>
  fact.rootConversationId !== undefined && fact.rootConversationId !== fact.conversationId;

class AntigravityInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;

  accept(fact: Payload): Outcome {
    if (fromSubAgent(fact)) return 'discard';
    if (this.outsideCurrentSession(fact)) return 'discard';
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

  private outsideCurrentSession(fact: Payload) {
    if (fact.event === 'SessionStart' || this.currentSession === undefined) return false;
    return fact.conversationId !== this.currentSession;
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
