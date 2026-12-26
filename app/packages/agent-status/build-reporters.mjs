import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const toReporterPath = agent => join(import.meta.dirname, 'lib', agent, 'reporter.ts');

export async function buildStatusReporters(outdir, options = {}) {
  const shared = { outdir, bundle: true, platform: 'node', ...options };
  await build({
    ...shared,
    entryPoints: Object.fromEntries(
      ['codex', 'claude', 'copilot', 'antigravity'].map(agent => [`${agent}-reporter`, toReporterPath(agent)]),
    ),
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
  });
  await build({
    ...shared,
    entryPoints: { 'pi-reporter': toReporterPath('pi') },
    format: 'esm',
    outExtension: { '.js': '.mjs' },
  });
  await build({
    ...shared,
    entryPoints: { 'opencode-reporter/tui': toReporterPath('opencode') },
    format: 'esm',
  });
  await writeFile(join(outdir, 'opencode-reporter/package.json'), JSON.stringify({ type: 'module' }));
}
