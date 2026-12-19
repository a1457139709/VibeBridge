import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildOpenCodeReporter } from './opencode-reporter.mjs';
import { listUnitTests, toTestBundleName } from './source-files.mjs';

const files = process.argv.slice(2);
const entries = files.length ? files : await listUnitTests();
if (!entries.length) throw new Error('No unit tests found.');
await mkdir('work/unit-tests', { recursive: true });
const directory = await mkdtemp(resolve('work/unit-tests/run-'));
try {
  await build({
    entryPoints: Object.fromEntries(entries.map(file => [toTestBundleName(file), file])),
    outdir: directory,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    external: ['node-pty', 'electron'],
  });
  await build({
    entryPoints: {
      storage: 'app/packages/persistence/worker.ts',
      terminal: 'app/packages/terminal/host.ts',
      'codex-reporter': 'app/packages/agent-status/codex-reporter.ts',
      'claude-reporter': 'app/packages/agent-status/claude-reporter.ts',
      'copilot-reporter': 'app/packages/agent-status/copilot-reporter.ts',
      'antigravity-reporter': 'app/packages/agent-status/antigravity-reporter.ts',
      'workbench-process': 'tests/fixtures/workbench-process.ts',
    },
    outdir: directory,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    external: ['node-pty'],
  });
  const binary = resolve(
    'node_modules/electron/dist',
    (await readFile('node_modules/electron/path.txt', 'utf8')).trim(),
  );
  await build({
    entryPoints: { 'pi-reporter': 'app/packages/agent-status/pi-reporter.ts' },
    outdir: directory,
    bundle: true,
    platform: 'node',
    format: 'esm',
    outExtension: { '.js': '.mjs' },
  });
  await buildOpenCodeReporter(directory);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const result = spawnSync(
    binary,
    ['--test', ...entries.map(file => resolve(directory, `${toTestBundleName(file)}.cjs`))],
    { stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: '1', VIBEBRIDGE_TEST_NODE: process.execPath } },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
