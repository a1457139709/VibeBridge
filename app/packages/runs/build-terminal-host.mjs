import { build } from 'esbuild';
import { join } from 'node:path';

export async function buildTerminalHost(outdir, options = {}) {
  await build({
    entryPoints: { terminal: join(import.meta.dirname, 'lib/terminal-host.ts') },
    outdir,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['node-pty'],
    ...options,
  });
}
