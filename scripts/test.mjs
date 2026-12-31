import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { buildStatusReporters } from '../app/packages/agent-status/build-reporters.mjs';
import { buildStorageWorker } from '../app/packages/persistence/build-worker.mjs';
import { buildTerminalHost } from '../app/packages/runs/build-terminal-host.mjs';
import { listTests } from './source-files.mjs';

const files = process.argv.slice(2);
const entries = files.length ? files : await listTests(/\.test\.ts$/);
if (!entries.length) throw new Error('No unit tests found.');
const entryPoints = Object.fromEntries(entries.map(f => [basename(f, '.ts'), f]));
const names = Object.keys(entryPoints);
if (names.length < entries.length) throw new Error('Two unit test files have the same name.');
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
    entryPoints: { 'workbench-process': 'tests/fixtures/workbench-process.ts' },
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
  await buildTerminalHost(directory);
  await buildStorageWorker(directory);
  await buildStatusReporters(directory);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const result = spawnSync(binary, ['--test', ...names.map(name => resolve(directory, `${name}.cjs`))], {
    stdio: 'inherit',
    env: { ...env, ELECTRON_RUN_AS_NODE: '1', VIBEBRIDGE_TEST_NODE: process.execPath },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
