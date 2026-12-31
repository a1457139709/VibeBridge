import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'import-paths');
  await copyFile('package.json', `${directory}/package.json`);
  return {
    write: async (file: string, source: string) => {
      await mkdir(dirname(`${directory}/${file}`), { recursive: true });
      await writeFile(`${directory}/${file}`, source);
    },
    run: () => {
      const result = spawnSync(
        process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath,
        [resolve('scripts/check-import-paths.mjs')],
        { cwd: directory, encoding: 'utf8', timeout: 10000 },
      );
      const reported = [...result.stderr.matchAll(/^(\S+):(\d+): (\S+) → (\S+)$/gm)].map(match => match.slice(1));
      return { status: result.status, stderr: result.stderr, reported };
    },
  };
}

test('the import path check rejects a relative import into an area that has an alias, in every import form', async context => {
  const f = await fixture(context);
  await f.write(
    'app/main/forms.ts',
    [
      "import { a } from '../shared/model';",
      "import type { B } from '../packages/forge';",
      "export { c } from '../packages/forge/domain';",
      "export const d = import('../packages/runs/domain');",
      "export type E = import('../shared/settings/settings').E;",
      "import '../shared/model';",
    ].join('\n'),
  );
  await f.write('app/packages/forge/tests/list.test.ts', "import { d } from '../../../../tests/support/directory';\n");
  await f.write('app/packages/forge-sidebar/protocol.ts', "import type { P } from '../forge/domain';\n");
  await f.write('tests/components/View.test.tsx', "import { a } from '../../app/shared/model';\n");

  const result = f.run();

  assert.equal(result.status, 1);
  assert.deepEqual(result.reported, [
    ['app/main/forms.ts', '1', '../shared/model', '#shared/model'],
    ['app/main/forms.ts', '2', '../packages/forge', '#packages/forge/index'],
    ['app/main/forms.ts', '3', '../packages/forge/domain', '#packages/forge/domain'],
    ['app/main/forms.ts', '4', '../packages/runs/domain', '#packages/runs/domain'],
    ['app/main/forms.ts', '5', '../shared/settings/settings', '#shared/settings/settings'],
    ['app/main/forms.ts', '6', '../shared/model', '#shared/model'],
    ['app/packages/forge-sidebar/protocol.ts', '1', '../forge/domain', '#packages/forge/domain'],
    ['app/packages/forge/tests/list.test.ts', '1', '../../../../tests/support/directory', '#test-support/directory'],
    ['tests/components/View.test.tsx', '1', '../../app/shared/model', '#shared/model'],
  ]);
});

test('the import path check rejects an alias import within its own area', async context => {
  const f = await fixture(context);
  await f.write('app/shared/settings/settings.ts', "import { a } from '#shared/model';\n");
  await f.write('app/packages/forge/index.ts', "import { b } from '#packages/forge/lib/forge';\n");
  await f.write('tests/runs.test.ts', "import { c } from '#test-support/directory';\n");

  const result = f.run();

  assert.equal(result.status, 1);
  assert.deepEqual(result.reported, [
    ['app/packages/forge/index.ts', '1', '#packages/forge/lib/forge', './lib/forge'],
    ['app/shared/settings/settings.ts', '1', '#shared/model', '../model'],
    ['tests/runs.test.ts', '1', '#test-support/directory', './support/directory'],
  ]);
});

test('the import path check accepts aliases across areas, relative paths within one, scripts and areas without an alias', async context => {
  const f = await fixture(context);
  await f.write('app/main/across.ts', "import { a } from '#shared/model';\nimport ts from 'typescript';\n");
  await f.write('app/packages/forge/lib/github/issues.ts', "import type { F } from '../../domain';\n");
  await f.write('tests/components/View.test.tsx', "import { V } from '../../app/renderer/View';\n");
  await f.write('tests/reporters.test.ts', "import { r } from '../app/packages/agent-status/build-reporters.mjs';\n");
  await f.write('app/main/text.ts', `export const text = "import a from '../shared/model'";\n`);

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});
