import { runCommandHookReporter } from '../reporter';

const event = process.argv[2];

runCommandHookReporter(
  'antigravity',
  raw => {
    const payload: Record<string, unknown> = Object.fromEntries(
      ['conversationId', 'rootConversationId', 'fullyIdle', 'terminationReason']
        .filter(key => key in raw)
        .map(key => [key, raw[key]]),
    );
    payload.event = event;
    const toolCall = raw.toolCall;
    if (toolCall && typeof toolCall === 'object') {
      if ('id' in toolCall) payload.toolCallId = toolCall.id;
      if ('name' in toolCall) payload.toolName = toolCall.name;
    }
    return payload;
  },
  '{}',
);
