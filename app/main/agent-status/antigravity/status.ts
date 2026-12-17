import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

const installStatusReporter = async ({ command }: Launch): Promise<PreparedLaunch> => ({ command });

const isFromSubAgent = (fact: Payload) =>
  fact.rootConversationId !== undefined && fact.rootConversationId !== fact.conversationId;

class AntigravityInterpreter implements StatusInterpreter {
  private currentSession: string | undefined;
  private openQuestionCalls = new Set<string>();

  interpretFact(fact: Payload): Outcome {
    if (isFromSubAgent(fact)) return 'discard';
    if (this.isOutsideCurrentSession(fact)) return 'discard';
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

  private isOutsideCurrentSession(fact: Payload) {
    if (fact.event === 'SessionStart' || this.currentSession === undefined) return false;
    return fact.conversationId !== this.currentSession;
  }

  clearOutcomeState() {
    this.openQuestionCalls.clear();
  }

  findSessionId() {
    return this.currentSession;
  }
}

export const antigravityStatusAdapter: StatusAdapter = {
  installStatusReporter,
  createInterpreter: () => new AntigravityInterpreter(),
};
