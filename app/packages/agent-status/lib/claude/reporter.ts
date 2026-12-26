import { createHash } from 'node:crypto';
import { runCommandHookReporter } from '../reporter';

function toCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toCanonicalJson).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${toCanonicalJson(item)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

runCommandHookReporter('claude', hookInput => {
  const payload = Object.fromEntries(
    [
      'hook_event_name',
      'session_id',
      'source',
      'prompt_id',
      'agent_id',
      'tool_name',
      'tool_use_id',
      'mcp_server_name',
      'elicitation_id',
    ]
      .filter(key => key in hookInput)
      .map(key => [key, hookInput[key]]),
  );
  if (typeof hookInput.tool_name === 'string' && hookInput.tool_input && typeof hookInput.tool_input === 'object') {
    payload.tool_input_hash = createHash('sha256')
      .update(toCanonicalJson([hookInput.tool_name, hookInput.tool_input]))
      .digest('hex');
  }
  if (Array.isArray(hookInput.background_tasks)) {
    payload.background_tasks = hookInput.background_tasks.map(task =>
      task && typeof task === 'object'
        ? {
            type: typeof task.type === 'string' ? task.type : undefined,
            status: typeof task.status === 'string' ? task.status : undefined,
          }
        : {},
    );
  }
  return payload;
});
