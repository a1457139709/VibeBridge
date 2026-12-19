import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function buildOpenCodeReporter(outdir, options = {}) {
  await build({
    entryPoints: { 'opencode-reporter/tui': 'app/packages/agent-status/opencode-reporter.ts' },
    outdir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    ...options,
  });
  await writeFile(join(outdir, 'opencode-reporter/package.json'), JSON.stringify({ type: 'module' }));
}
