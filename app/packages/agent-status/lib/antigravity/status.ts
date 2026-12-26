import type { Launch, Outcome, Payload, PreparedLaunch, StatusAdapter, StatusInterpreter } from '../adapter';

const addStatusReporter = async ({ command }: Launch): Promise<PreparedLaunch> => ({ command });

const isFromSubAgent = (fact: Payload) =>
  fact.rootConversationId !== undefined && fact.rootConversationId !== fact.conversationId;

class AntigravityInterpreter implements StatusInterpreter {
  private currentSessionId: string | undefined;
  private openQuestionCalls = new Set<string>();

  interpretFact(fact: Payload): Outcome {
    if (isFromSubAgent(fact)) return 'discard';
    if (this.isOutsideCurrentSession(fact)) return 'discard';
    switch (fact.event) {
      case 'SessionStart':
        if (typeof fact.conversationId !== 'string' || !fact.conversationId) return 'error';
        if (fact.conversationId !== this.currentSessionId) this.openQuestionCalls.clear();
        this.currentSessionId = fact.conversationId;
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
    if (fact.event === 'SessionStart' || this.currentSessionId === undefined) return false;
    return fact.conversationId !== this.currentSessionId;
  }

  clearOutcomeState() {
    this.openQuestionCalls.clear();
  }

  findSessionId() {
    return this.currentSessionId;
  }
}

export const antigravityStatusAdapter: StatusAdapter = {
  addStatusReporter,
  createInterpreter: () => new AntigravityInterpreter(),
};
