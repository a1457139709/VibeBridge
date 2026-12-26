import { runCommandHookReporter } from '../reporter';

const event = process.argv[2];

runCommandHookReporter('copilot', hookInput => {
  const payload = Object.fromEntries(
    ['sessionId', 'source', 'notification_type', 'errorContext']
      .filter(key => key in hookInput)
      .map(key => [key, hookInput[key]]),
  );
  payload.event = event;
  payload.fromSubAgent = 'parentAgentId' in hookInput;
  if ('prompt' in hookInput)
    payload.systemNotification =
      typeof hookInput.prompt === 'string' && hookInput.prompt.startsWith('<system_notification>');
  return payload;
});
