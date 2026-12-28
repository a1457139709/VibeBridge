import { build } from 'esbuild';
import { join } from 'node:path';

export async function buildStorageWorker(outdir, options = {}) {
  await build({
    entryPoints: { storage: join(import.meta.dirname, 'lib/storage-worker.ts') },
    outdir,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    ...options,
  });
}
