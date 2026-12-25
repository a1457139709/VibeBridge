import { createOrderedSender, readReportingContext } from '../reporter';

type Payload = Record<string, unknown>;
interface Context {
  isIdle(): boolean;
  hasPendingMessages(): boolean;
  sessionManager: { getSessionId(): string };
}
interface ExtensionAPI {
  on(name: string, handler: (event: Payload, context: Context) => Promise<void>): void;
}
const findField = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;

export default function reportPiEvents(pi: ExtensionAPI) {
  const reportingContext = readReportingContext('pi');
  if (!reportingContext) return;
  const sendPayload = createOrderedSender(reportingContext);
  const events = [
    'session_start',
    'session_switch',
    'session_fork',
    'session_tree',
    'session_shutdown',
    'agent_start',
    'agent_end',
    'agent_settled',
    'message_end',
    'ui_prompt_start',
    'ui_prompt_end',
    'tool_execution_start',
    'tool_execution_end',
    'session_before_compact',
    'session_compact',
    'session_compact_failed',
  ];
  for (const name of events)
    pi.on(name, (event, piContext) => {
      let payload: Payload;
      try {
        payload = { type: event.type, isIdle: piContext.isIdle(), hasPendingMessages: piContext.hasPendingMessages() };
        if (name === 'message_end') {
          payload.message = {
            role: findField(event.message, 'role'),
            stopReason: findField(event.message, 'stopReason'),
          };
        }
        if (name === 'agent_end') {
          const messages = Array.isArray(event.messages) ? event.messages : [];
          const assistantMessage = messages.findLast(message => message?.role === 'assistant');
          payload.finalStopReason =
            typeof assistantMessage?.stopReason === 'string' ? assistantMessage.stopReason : null;
        }
        if (name === 'agent_settled') payload.aborted = event.aborted;
        if (name.startsWith('session_') && name.includes('compact')) {
          payload.reason = event.reason;
          payload.willRetry = event.willRetry;
          payload.aborted = event.aborted;
        }
      } catch {
        payload = { observation: 'lost' };
      }
      if (!('observation' in payload) && name !== 'session_shutdown') {
        try {
          payload.sessionId = piContext.sessionManager.getSessionId();
        } catch {}
      }
      return sendPayload(payload);
    });
}
