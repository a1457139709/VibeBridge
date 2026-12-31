import { build } from 'esbuild';
import { buildStatusReporters } from '../app/packages/agent-status/build-reporters.mjs';
import { buildStorageWorker } from '../app/packages/persistence/build-worker.mjs';
import { buildTerminalHost } from '../app/packages/runs/build-terminal-host.mjs';

await build({
  entryPoints: {
    main: 'app/main/electron.ts',
    preload: 'app/main/preload.ts',
  },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: true,
});

await buildTerminalHost('dist', { target: 'node22', sourcemap: true });
await buildStorageWorker('dist', { target: 'node22', sourcemap: true });
await buildStatusReporters('dist', { target: 'node22', sourcemap: true });
