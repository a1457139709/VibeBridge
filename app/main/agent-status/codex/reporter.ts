import { runCommandHookReporter } from '../reporter';

runCommandHookReporter('codex', hookInput =>
  Object.fromEntries(
    ['hook_event_name', 'session_id', 'source', 'turn_id', 'agent_id', 'tool_name', 'tool_use_id']
      .filter(key => key in hookInput)
      .map(key => [key, hookInput[key]]),
  ),
);
