import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { listComponentTests, toTestBundleName } from './source-files.mjs';

const files = process.argv.slice(2);
const entries = files.length ? files : await listComponentTests();
if (!entries.length) throw new Error('No component tests found.');
await mkdir('work/component-tests', { recursive: true });
const directory = await mkdtemp(resolve('work/component-tests/run-'));
try {
  await build({
    entryPoints: Object.fromEntries(entries.map(file => [toTestBundleName(file), file])),
    outdir: directory,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    outExtension: { '.js': '.cjs' },
  });
  const result = spawnSync(
    process.execPath,
    ['--test', ...entries.map(file => resolve(directory, `${toTestBundleName(file)}.cjs`))],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
