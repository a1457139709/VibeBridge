import { build } from 'esbuild';
import { buildOpenCodeReporter } from './opencode-reporter.mjs';

await build({
  entryPoints: {
    main: 'app/main/electron.ts',
    preload: 'app/main/preload.ts',
    terminal: 'app/packages/terminal/host.ts',
    storage: 'app/packages/persistence/worker.ts',
    'codex-reporter': 'app/packages/agent-status/codex-reporter.ts',
    'claude-reporter': 'app/packages/agent-status/claude-reporter.ts',
    'copilot-reporter': 'app/packages/agent-status/copilot-reporter.ts',
    'antigravity-reporter': 'app/packages/agent-status/antigravity-reporter.ts',
  },
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron', 'node-pty'],
  sourcemap: true,
});

await build({
  entryPoints: { 'pi-reporter': 'app/packages/agent-status/pi-reporter.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
});

await buildOpenCodeReporter('dist', { target: 'node22', sourcemap: true });
