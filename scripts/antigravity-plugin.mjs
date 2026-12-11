import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const name = 'vibebridge-status-reporter';
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
const handler = event => ({ type: 'command', command: `./report ${event}`, timeout: 3 });

const hooks = {
  [name]: {
    SessionStart: [handler('SessionStart')],
    PreInvocation: [handler('PreInvocation')],
    PreToolUse: [{ matcher: 'ask_question', hooks: [handler('PreToolUse')] }],
    PostToolUse: [{ matcher: '', hooks: [handler('PostToolUse')] }],
    Stop: [handler('Stop')],
  },
};

const shortScript = ({ electron, reporters }) =>
  [
    '#!/bin/sh',
    'if [ -z "$VIBEBRIDGE_STATUS_CONTEXT" ]; then',
    "  printf '{}'",
    '  exit 0',
    'fi',
    'export ELECTRON_RUN_AS_NODE=1',
    `exec ${quote(electron)} ${quote(join(reporters, 'antigravity-reporter.cjs'))} "$1"`,
    '',
  ].join('\n');

export async function installAntigravityPlugin({ plugins, electron, reporters }) {
  const plugin = join(plugins, name);
  await rm(plugin, { recursive: true, force: true });
  await mkdir(plugin, { recursive: true });
  await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ name }, null, 2) + '\n');
  await writeFile(join(plugin, 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
  await writeFile(join(plugin, 'report'), shortScript({ electron, reporters }));
  await chmod(join(plugin, 'report'), 0o755);
  return plugin;
}
