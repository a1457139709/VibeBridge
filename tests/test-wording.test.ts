import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'test-wording');
  await mkdir(`${directory}/tests`);
  const write = async (file: string, source: string) => {
    await mkdir(dirname(`${directory}/${file}`), { recursive: true });
    await writeFile(`${directory}/${file}`, source);
  };
  return {
    write,
    run: (...args: string[]) =>
      spawnSync(
        process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath,
        [resolve('scripts/check-test-wording.mjs'), ...args],
        { cwd: directory, encoding: 'utf8', timeout: 10000 },
      ),
  };
}

const reported = (stderr: string) =>
  [...stderr.matchAll(/^(\S+): (\d+) wording queries \(lines ([\d, ]+)\)$/gm)].map(([, file, count, lines]) => [
    file,
    Number(count),
    lines,
  ]);

test('the test wording check rejects text queries and hard-coded accessible names, naming file and line', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/components/View.test.tsx',
    [
      "screen.getByText('Saved');",
      'await within(row).findAllByText(/Open/);',
      "screen.getByRole('button', { name: 'Save' });",
      "screen.queryByRole('link', { name: /details/i });",
      "screen.getByRole('menuitem', { name: en ? 'Edit project' : '编辑项目' });",
      "screen.getByRole('button', { name: `Project menu: ${project.name}` });",
      "screen.getByLabelText('Blocked by #1');",
      'queryByText(value);',
    ].join('\n'),
  );
  await f.write(
    'tests/support/helpers.ts',
    "export const save = () => screen.findByRole('button', { name: 'Save' });\n",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
    ['tests/components/View.test.tsx', 8, '1, 2, 3, 4, 5, 6, 7, 8'],
    ['tests/support/helpers.ts', 1, '1'],
  ]);
  assert.match(result.stderr, /^Tests confirm behaviour, not wording:$/m);
});

test('the test wording check follows names bound in the same file to fixed text', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/components/View.test.tsx',
    [
      "const save = 'Save';",
      'const name = `Project menu: ${project.name}`;',
      "const entry = (count: number) => `${count} · ${t('done')}`;",
      'function label(state: string) {',
      '  return `${state}, ready`;',
      '}',
      "screen.getByRole('button', { name: save });",
      "screen.getByRole('button', { name });",
      "screen.getByRole('button', { name: entry(2) });",
      "screen.getByRole('button', { name: label('a') });",
      "screen.getByRole('button', { name: `${t('projectMenu')} ${project.name}` });",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [['tests/components/View.test.tsx', 5, '7, 8, 9, 10, 11']]);
});

test('the test wording check accepts localized names, structural queries, fixtures and desktop tests', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/components/View.test.tsx',
    [
      "screen.getByRole('textbox', { name: t('localDirectory') });",
      "screen.getByRole('group', { name: t('subIssuesOf', { number: 10 }) });",
      "const titleOf = (name: string) => screen.getByRole('button', { name });",
      "screen.getAllByRole('row');",
      "screen.getByRole('button', { name: `${t('projectMenu')}${project.name}` });",
      'const forgeName = testForge.name;',
      "const saved = t('saved');",
      'const titled = (count: number) => issue(count).title;',
      "screen.getByRole('button', { name: forgeName });",
      "screen.getByRole('button', { name: saved });",
      "screen.getByRole('button', { name: titled(13) });",
      "screen.getByRole('button', { name: issue(13).title });",
      "screen.getByRole('button', { name: showSidebar });",
      "screen.getByRole('button', { name: summaryEntry(2, 'done') });",
      "const label = 'unrelated';",
      "const named = (label: string) => screen.getByRole('button', { name: label });",
    ].join('\n'),
  );
  await f.write('tests/fixtures/workbench-process.ts', "screen.getByText('fixture');\n");
  await f.write('tests/desktop/menu.test.cjs', "screen.getByText('desktop');\n");

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test("the test wording check reads each package's tests too", async context => {
  const f = await fixture(context);
  await f.write('app/packages/ui/tests/notices.test.tsx', "screen.getByText('Saved');\n");
  await f.write('app/packages/ui/notices.tsx', "export const saved = 'Saved';\n");

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [['app/packages/ui/tests/notices.test.tsx', 1, '1']]);
});
