import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { statusAdapters } from '../main';

test('a reporter command without hook arguments runs only the reporter file, as Claude and Codex hooks use it', async t => {
  const directory = await mkdtemp(resolve('work/reporter-commands-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const claude = await statusAdapters.claude.addStatusReporter({
    command: { command: 'claude', args: ['--settings', '{}'] },
    directory,
    resourceDirectory: directory,
  });
  const claudeHooks = JSON.parse(claude.command.args.at(-1) ?? '{}').hooks;
  assert.match(claudeHooks.Stop[0].hooks[0].command, /^ELECTRON_RUN_AS_NODE=1 '[^']+' '[^']+\/claude-reporter\.cjs'$/);
  const copilot = await statusAdapters.copilot.addStatusReporter({
    command: { command: 'copilot', args: [] },
    directory,
    resourceDirectory: directory,
  });
  t.after(() => copilot.cleanup?.());
  const plugin = copilot.command.args[copilot.command.args.indexOf('--plugin-dir') + 1];
  const copilotHooks = JSON.parse(await readFile(join(plugin, 'hooks.json'), 'utf8')).hooks;
  assert.match(
    copilotHooks.agentStop[0].bash,
    /^ELECTRON_RUN_AS_NODE=1 '[^']+' '[^']+\/copilot-reporter\.cjs' 'agentStop'$/,
  );
});
