import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const reporterFile = 'antigravity-reporter.cjs';
const pluginName = 'vibebridge-status-reporter';
const quoteShellArgument = value => `'${value.replaceAll("'", "'\\''")}'`;
const buildHookHandler = event => ({ type: 'command', command: `./report ${event}`, timeout: 3 });

const hooks = {
  [pluginName]: {
    SessionStart: [buildHookHandler('SessionStart')],
    PreInvocation: [buildHookHandler('PreInvocation')],
    PreToolUse: [{ matcher: '^ask_question$', hooks: [buildHookHandler('PreToolUse')] }],
    PostToolUse: [{ matcher: '', hooks: [buildHookHandler('PostToolUse')] }],
    Stop: [buildHookHandler('Stop')],
  },
};

const buildReportScript = ({ electron, reporters }) => {
  const executable = quoteShellArgument(electron);
  const reporter = quoteShellArgument(join(reporters, reporterFile));
  return [
    '#!/bin/sh',
    `if [ -n "$VIBEBRIDGE_STATUS_CONTEXT" ] && [ -x ${executable} ] && [ -f ${reporter} ]; then`,
    `  ELECTRON_RUN_AS_NODE=1 ${executable} ${reporter} "$1" >/dev/null`,
    'fi',
    'case "$1" in',
    `  PreToolUse) printf '{"decision":"allow"}' ;;`,
    "  *) printf '{}' ;;",
    'esac',
    '',
  ].join('\n');
};

export async function installAntigravityPlugin({ plugins, electron, reporters }) {
  const plugin = join(plugins, pluginName);
  await rm(plugin, { recursive: true, force: true });
  await mkdir(plugin, { recursive: true });
  await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ name: pluginName }, null, 2) + '\n');
  await writeFile(join(plugin, 'hooks.json'), JSON.stringify(hooks, null, 2) + '\n');
  await writeFile(join(plugin, 'report'), buildReportScript({ electron, reporters }));
  await chmod(join(plugin, 'report'), 0o755);
  return plugin;
}
