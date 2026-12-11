import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

const prepare = async ({ command }: Launch): Promise<PreparedLaunch> => ({ command });

const fromSubAgent = (fact: Payload) =>
  fact.rootConversationId !== undefined && fact.rootConversationId !== fact.conversationId;

class AntigravityInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;
  private openQuestionCalls = new Set<string>();

  accept(fact: Payload): Outcome {
    if (fromSubAgent(fact)) return 'discard';
    if (this.outsideCurrentSession(fact)) return 'discard';
    switch (fact.event) {
      case 'SessionStart':
        if (typeof fact.conversationId !== 'string' || !fact.conversationId) return 'error';
        if (fact.conversationId !== this.currentSession) this.openQuestionCalls.clear();
        this.currentSession = fact.conversationId;
        return 'keep';
      case 'PreInvocation':
        this.openQuestionCalls.clear();
        return 'busy';
      case 'PreToolUse':
        if (fact.toolName !== 'ask_question' || typeof fact.toolCallId !== 'string') return 'error';
        this.openQuestionCalls.add(fact.toolCallId);
        return 'needs-input';
      case 'PostToolUse':
        if (typeof fact.toolCallId === 'string') this.openQuestionCalls.delete(fact.toolCallId);
        return this.openQuestionCalls.size ? 'needs-input' : 'busy';
      case 'Stop':
        this.openQuestionCalls.clear();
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

  discardEvidence() {
    this.openQuestionCalls.clear();
  }

  sessionId() {
    return this.currentSession;
  }
}

export const antigravityStatusAdapter: StatusAdapter = {
  prepare,
  createInterpreter: () => new AntigravityInterpreter(),
};
