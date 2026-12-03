import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'test-branches');
  await mkdir(`${directory}/scripts`, { recursive: true });
  const write = async (file: string, source: string) => {
    await mkdir(dirname(`${directory}/${file}`), { recursive: true });
    await writeFile(`${directory}/${file}`, source);
  };
  return {
    write,
    baseline: (counts: Record<string, number>) => write('scripts/test-branch-baseline.json', JSON.stringify(counts)),
    storedBaseline: async () => JSON.parse(await readFile(`${directory}/scripts/test-branch-baseline.json`, 'utf8')),
    run: (...args: string[]) =>
      spawnSync(
        process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath,
        [resolve('scripts/check-test-branches.mjs'), ...args],
        { cwd: directory, encoding: 'utf8', timeout: 10000 },
      ),
  };
}

const beyondBaseline = (stderr: string) =>
  [...stderr.matchAll(/^(\S+): (\d+) string-literal branches, 0 allowed \(lines ([\d, ]+)\)$/gm)].map(
    ([, file, count, lines]) => ({ file, count: Number(count), lines: lines?.split(', ').map(Number) }),
  );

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
  assert.deepEqual(beyondBaseline(result.stderr), [
    { file: 'tests/components/panel.test.tsx', count: 1, lines: [1] },
    { file: 'tests/tabs.test.ts', count: 2, lines: [4, 5] },
  ]);
});

test('a string-literal comparison anywhere in a condition counts, in desktop runs and module tests too', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/settings.test.ts',
    [
      "test('commit', () => {",
      "  if (result.ok || result.kind !== 'validation') throw new Error();",
      "  const label = !(mode === 'wide') ? narrow : wide;",
      "  if (items.some(item => item.state === 'open')) close();",
      '});',
    ].join('\n'),
  );
  await f.write(
    'tests/desktop/summary.test.cjs',
    [
      "const label = navigation => (navigation === 'collapseNavigation' ? 'collapsed' : 'expanded');",
      'module.exports = {',
      '  async run(context) {',
      "    const target = context.navigation === 'collapseNavigation' ? collapse : expand;",
      '  },',
      '};',
    ].join('\n'),
  );
  await f.write('tests/desktop/menu.test.mjs', "test('menu', () => { if (ready && role !== 'menu') open(); });");
  await f.write('tests/fixtures/gh-cli.cjs', "test('fixture', () => { if (kind === 'issue') read(); });");

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(beyondBaseline(result.stderr), [
    { file: 'tests/desktop/menu.test.mjs', count: 1, lines: [1] },
    { file: 'tests/desktop/summary.test.cjs', count: 1, lines: [4] },
    { file: 'tests/settings.test.ts', count: 3, lines: [2, 3, 4] },
  ]);
});

test('string-literal branches within the baseline pass', async context => {
  const f = await fixture(context);
  await f.write('tests/tabs.test.ts', branchingTest);
  await f.baseline({ 'tests/tabs.test.ts': 2 });

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('a baseline above the branches found fails until it is lowered', async context => {
  const f = await fixture(context);
  await f.write('tests/tabs.test.ts', branchingTest);
  await f.baseline({ 'tests/tabs.test.ts': 3 });

  const failed = f.run();
  const lowered = f.run('--update');

  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(lowered.status, 0, lowered.stderr);
  assert.deepEqual(await f.storedBaseline(), { 'tests/tabs.test.ts': 2 });
});
