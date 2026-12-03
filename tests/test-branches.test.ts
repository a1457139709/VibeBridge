import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'test-branches');
  await mkdir(`${directory}/scripts`, { recursive: true });
  return {
    write: async (file: string, source: string) => {
      await mkdir(dirname(`${directory}/${file}`), { recursive: true });
      await writeFile(`${directory}/${file}`, source);
    },
    run: () =>
      spawnSync(process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath, [resolve('scripts/check-test-branches.mjs')], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 10000,
      }),
  };
}

const branchingTest = [
  "const kindOf = (tab: string) => (tab === 'issues' ? 'issue' : 'pullRequest');",
  "test('each tab', async () => {",
  "  for (const tab of ['issues', 'pullRequests']) {",
  "    if (tab === 'pullRequests') await showList(tab);",
  "    const kind = tab !== 'issues' ? 'pullRequest' : 'issue';",
  '    if (tab === other) await showList(other);',
  '  }',
  '});',
].join('\n');

test('a test body that branches on a comparison with a string literal fails beyond the baseline, naming file and lines', async context => {
  const f = await fixture(context);
  await f.write('tests/tabs.test.ts', branchingTest);
  await f.write('tests/components/panel.test.tsx', "test('panel', () => { if (mode === 'wide') wide(); });");

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^tests\/tabs\.test\.ts: 2 string-literal branches, 0 allowed \(lines 4, 5\)$/m);
  assert.match(
    result.stderr,
    /^tests\/components\/panel\.test\.tsx: 1 string-literal branches, 0 allowed \(lines 1\)$/m,
  );
  assert.match(result.stderr, /A test body has no branches/);
});

test('string-literal branches within the baseline pass', async context => {
  const f = await fixture(context);
  await f.write('tests/tabs.test.ts', branchingTest);
  await f.write('scripts/test-branch-baseline.json', JSON.stringify({ 'tests/tabs.test.ts': 2 }));

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('a baseline above the branches found fails until it is lowered', async context => {
  const f = await fixture(context);
  await f.write('tests/tabs.test.ts', branchingTest);
  await f.write('scripts/test-branch-baseline.json', JSON.stringify({ 'tests/tabs.test.ts': 3 }));

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^tests\/tabs\.test\.ts: 2 string-literal branches, baseline 3$/m);
});
