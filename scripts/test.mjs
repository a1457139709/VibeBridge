import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { buildOpenCodeReporter } from './opencode-reporter.mjs';
import { listPackageTests } from './source-files.mjs';

const listFilesIn = async directory => (await readdir(directory)).map(name => `${directory}/${name}`);

const files = process.argv.slice(2);
const entries = files.length
  ? files
  : [...(await listFilesIn('tests')), ...(await listPackageTests(/\.ts$/))].filter(file => file.endsWith('.test.ts'));
if (!entries.length) throw new Error('No unit tests found.');
const entryPoints = Object.fromEntries(entries.map(file => [basename(file, '.ts'), file]));
if (Object.keys(entryPoints).length !== entries.length) throw new Error('Two unit test files share one name.');
await mkdir('work/unit-tests', { recursive: true });
const directory = await mkdtemp(resolve('work/unit-tests/run-'));
try {
  await build({
    entryPoints,
    outdir: directory,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    external: ['node-pty', 'electron'],
  });
  await build({
    entryPoints: {
      storage: 'app/main/persistence/storage-worker.ts',
      terminal: 'app/terminal/host.ts',
      'codex-reporter': 'app/main/agent-status/codex/reporter.ts',
      'claude-reporter': 'app/main/agent-status/claude/reporter.ts',
      'copilot-reporter': 'app/main/agent-status/copilot/reporter.ts',
      'antigravity-reporter': 'app/main/agent-status/antigravity/reporter.ts',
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
    entryPoints: { 'pi-reporter': 'app/main/agent-status/pi/reporter.ts' },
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
    ['--test', ...Object.keys(entryPoints).map(name => resolve(directory, `${name}.cjs`))],
    { stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: '1', VIBEBRIDGE_TEST_NODE: process.execPath } },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
