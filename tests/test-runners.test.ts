import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'test-runners');
  const write = async (file: string, source: string) => {
    await mkdir(dirname(`${directory}/${file}`), { recursive: true });
    await writeFile(`${directory}/${file}`, source);
  };
  const node = (args: string[]) =>
    spawnSync(process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath, args, {
      cwd: directory,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')),
      encoding: 'utf8',
      timeout: 30000,
    });
  return {
    write,
    listTests: (list: 'listUnitTests' | 'listComponentTests') => {
      const module = pathToFileURL(resolve('scripts/source-files.mjs')).href;
      const result = node([
        '--input-type=module',
        '-e',
        `const { ${list} } = await import('${module}'); console.log(JSON.stringify(await ${list}()));`,
      ]);
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    },
    runComponentTests: () => node([resolve('scripts/test-components.mjs')]),
  };
}

const passingTest = (title: string) => `import test from 'node:test';\ntest('${title}', () => {});\n`;

test("the unit test run finds tests/*.test.ts and each package's tests/**/*.test.ts", async context => {
  const f = await fixture(context);
  await f.write('tests/workbench.test.ts', passingTest('workbench'));
  await f.write('tests/support/until.ts', 'export const until = 1;');
  await f.write('tests/components/panel.test.tsx', passingTest('panel'));
  await f.write('app/packages/dispatch/tests/order.test.ts', passingTest('order'));
  await f.write('app/packages/dispatch/tests/storage/records.test.ts', passingTest('records'));
  await f.write('app/packages/dispatch/tests/menu.test.tsx', passingTest('menu'));
  await f.write('app/packages/dispatch/lib/order.test.ts', passingTest('not a test location'));

  assert.deepEqual(f.listTests('listUnitTests'), [
    'tests/workbench.test.ts',
    'app/packages/dispatch/tests/order.test.ts',
    'app/packages/dispatch/tests/storage/records.test.ts',
  ]);
});

test("the component test run finds tests/components/*.test.tsx and each package's tests/**/*.test.tsx", async context => {
  const f = await fixture(context);
  await f.write('tests/components/panel.test.tsx', passingTest('panel'));
  await f.write('tests/workbench.test.ts', passingTest('workbench'));
  await f.write('app/packages/dispatch/tests/menu.test.tsx', passingTest('menu'));
  await f.write('app/packages/dispatch/tests/order.test.ts', passingTest('order'));

  assert.deepEqual(f.listTests('listComponentTests'), [
    'tests/components/panel.test.tsx',
    'app/packages/dispatch/tests/menu.test.tsx',
  ]);
});

test('the component test run runs package tests beside root tests, even when two packages name a test alike', async context => {
  const f = await fixture(context);
  await f.write('tests/components/panel.test.tsx', passingTest('root panel'));
  await f.write('app/packages/dispatch/tests/panel.test.tsx', passingTest('dispatch panel'));
  await f.write('app/packages/workspace/tests/panel.test.tsx', passingTest('workspace panel'));

  const result = f.runComponentTests();

  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const title of ['root panel', 'dispatch panel', 'workspace panel'])
    assert.match(result.stdout, new RegExp(`^✔ ${title} `, 'm'));
});

test('every component test runs in a DOM without importing one', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/ui/tests/notices.test.tsx',
    `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('has a document', () => assert.equal(document.body.tagName, 'BODY'));\n`,
  );

  const result = f.runComponentTests();

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^✔ has a document /m);
});
