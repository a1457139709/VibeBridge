import { runCommandHookReporter } from './lib/reporting';

const event = process.argv[2];

runCommandHookReporter('copilot', raw => {
  const payload = Object.fromEntries(
    ['sessionId', 'source', 'notification_type', 'errorContext'].filter(key => key in raw).map(key => [key, raw[key]]),
  );
  payload.event = event;
  payload.fromSubAgent = 'parentAgentId' in raw;
  if ('prompt' in raw)
    payload.systemNotification = typeof raw.prompt === 'string' && raw.prompt.startsWith('<system_notification>');
  return payload;
});
