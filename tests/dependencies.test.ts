import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'dependencies');
  const write = async (file: string, source: string) => {
    await mkdir(dirname(`${directory}/${file}`), { recursive: true });
    await writeFile(`${directory}/${file}`, source);
  };
  await write('tsconfig.json', '{ "compilerOptions": { "allowJs": true } }');
  await mkdir(`${directory}/app`, { recursive: true });
  await mkdir(`${directory}/tests`, { recursive: true });
  return {
    write,
    run: () =>
      spawnSync(
        process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath,
        [
          '--import',
          pathToFileURL(resolve('scripts/typescript6-for-dependency-cruiser.mjs')).href,
          resolve('node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'),
          'app',
          'tests',
          '--config',
          resolve('.dependency-cruiser.cjs'),
          '--output-type',
          'err-long',
        ],
        { cwd: directory, encoding: 'utf8', timeout: 30000 },
      ),
  };
}

const violations = (output: string) =>
  [...output.matchAll(/^ {2}error ([a-z-]+): (\S+)(?: →(?: (\S+))?)? *\n((?: {6}.*\n)*)/gm)].map(
    ([, rule, from, to, via]) => {
      const steps = via ? via.trim().split(/ →\s+/) : [to];
      return `${rule}: ${[from, ...steps].filter(Boolean).join(' → ')}`;
    },
  );

const reported = (output: string) =>
  violations(output)
    .sort()
    .map(line => {
      const [rule, path] = line.split(': ');
      const steps = path.split(' → ');
      return { rule, from: steps[0], to: steps.at(-1) };
    });

test('a file outside a package that imports a file inside the package fails, naming the rule and both files', async context => {
  const f = await fixture(context);
  await f.write(
    'app/renderer/menu.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const menu = order;",
  );
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    { rule: 'entrypoint-boundary-from-app', from: 'app/renderer/menu.ts', to: 'app/packages/dispatch/lib/order.ts' },
  ]);
});

test('files import a package through its root files, and files inside one package import each other freely', async context => {
  const f = await fixture(context);
  await f.write(
    'app/renderer/menu.ts',
    "import { order } from '../packages/dispatch/renderer';\nexport const menu = order;",
  );
  await f.write('app/packages/dispatch/renderer.tsx', "import { order } from './lib/order';\nexport { order };");
  await f.write(
    'app/packages/dispatch/lib/order.ts',
    "import { step } from './steps/step';\nexport const order = step;",
  );
  await f.write('app/packages/dispatch/lib/steps/step.ts', 'export const step = 1;');

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test("a package's test that imports the package's own implementation fails", async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');
  await f.write(
    'app/packages/dispatch/tests/order.test.ts',
    "import { order } from '../lib/order';\nexport { order };",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    {
      rule: 'tests-through-entrypoints',
      from: 'app/packages/dispatch/tests/order.test.ts',
      to: 'app/packages/dispatch/lib/order.ts',
    },
  ]);
});

test("a package's test imports package entries and its own test helpers", async context => {
  const f = await fixture(context);
  await f.write('app/packages/kit/serial-queue.ts', 'export const queue = 1;');
  await f.write('app/packages/dispatch/contract.ts', 'export const order = 1;');
  await f.write('app/packages/dispatch/tests/support/orders.ts', "export { order } from '../../contract';");
  await f.write(
    'app/packages/dispatch/tests/order.test.ts',
    "import { order } from './support/orders';\nimport { queue } from '../../kit/serial-queue';\nexport { order, queue };",
  );

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test("a package's own non-test file that imports the package's tests/ fails", async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/tests/support/orders.ts', 'export const order = 1;');
  await f.write('app/packages/dispatch/main.ts', "import { order } from './tests/support/orders';\nexport { order };");

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    {
      rule: 'tests-folder-is-private',
      from: 'app/packages/dispatch/main.ts',
      to: 'app/packages/dispatch/tests/support/orders.ts',
    },
  ]);
});

test("a root test fixture that reaches into a package's tests/ fails", async context => {
  const f = await fixture(context);
  await f.write('app/packages/forge/tests/fixtures/fake-github.cjs', 'exports.answerGh = () => 0;');
  await f.write(
    'tests/fixtures/gh-cli.cjs',
    "const { answerGh } = require('../../app/packages/forge/tests/fixtures/fake-github.cjs');\nanswerGh();",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    {
      rule: 'entrypoint-boundary-from-app',
      from: 'tests/fixtures/gh-cli.cjs',
      to: 'app/packages/forge/tests/fixtures/fake-github.cjs',
    },
    {
      rule: 'tests-folder-is-private',
      from: 'tests/fixtures/gh-cli.cjs',
      to: 'app/packages/forge/tests/fixtures/fake-github.cjs',
    },
  ]);
});

test("root tests and a package's tests share fixtures in tests/fixtures/", async context => {
  const f = await fixture(context);
  await f.write('tests/fixtures/fake-github.cjs', 'exports.answerGh = () => 0;');
  await f.write('tests/fixtures/gh-cli.cjs', "const { answerGh } = require('./fake-github.cjs');\nanswerGh();");
  await f.write(
    'app/packages/forge/tests/memory-gh.ts',
    "import { answerGh } from '../../../../tests/fixtures/fake-github.cjs';\nexport const gh = answerGh;",
  );

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test('two files that import each other fail as one cycle, naming the files around it', async context => {
  const f = await fixture(context);
  await f.write('app/main/dispatch.ts', "import { store } from './dispatch-storage';\nexport const dispatch = store;");
  await f.write(
    'app/main/dispatch-storage.ts',
    "import { dispatch } from './dispatch';\nexport const store = () => dispatch;",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.match(
    violations(result.stdout).join('\n'),
    /^no-circular: app\/main\/dispatch-storage\.ts → app\/main\/dispatch\.ts → app\/main\/dispatch-storage\.ts$/m,
  );
});

test('a renderer entry that reaches node:fs two imports away fails, naming the path to it', async context => {
  const f = await fixture(context);
  await f.write('app/packages/settings/renderer.tsx', "import { Page } from './lib/page';\nexport { Page };");
  await f.write(
    'app/packages/settings/lib/page.tsx',
    "import { read } from './file';\nexport const Page = () => read;",
  );
  await f.write(
    'app/packages/settings/lib/file.ts',
    "import { readFile } from 'node:fs/promises';\nexport const read = readFile;",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.match(
    violations(result.stdout).join('\n'),
    /^renderer-process: app\/packages\/settings\/renderer\.tsx → app\/packages\/settings\/lib\/page\.tsx → app\/packages\/settings\/lib\/file\.ts → (node:)?fs\/promises$/m,
  );
});

test("a renderer entry that reaches a package's main-process entry fails", async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/renderer.tsx',
    "import { projects } from '../projects/main';\nexport { projects };",
  );
  await f.write('app/packages/projects/main.ts', 'export const projects = 1;');

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    { rule: 'renderer-process', from: 'app/packages/settings/renderer.tsx', to: 'app/packages/projects/main.ts' },
  ]);
});

test('a contract that reaches a third-party library other than zod fails', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/contract.ts',
    "import { z } from 'zod';\nimport { parse } from '../kit/toml';\nexport const schema = z.string().transform(parse);",
  );
  await f.write('app/packages/kit/toml.ts', "import { parse } from 'smol-toml';\nexport { parse };");

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(
    reported(result.stdout).map(({ rule, from }) => ({ rule, from })),
    [{ rule: 'contract-any-process', from: 'app/packages/settings/contract.ts' }],
  );
  assert.match(
    violations(result.stdout).join('\n'),
    /^contract-any-process: .* → app\/packages\/kit\/toml\.ts → \S*smol-toml\S*$/m,
  );
});

test("a contract that reaches its own package's implementation fails", async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/contract.ts',
    "import { z } from 'zod';\nimport { field } from './lib/field';\nexport const schema = z.object({ field });",
  );
  await f.write('app/packages/settings/lib/field.ts', "import { z } from 'zod';\nexport const field = z.string();");

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    {
      rule: 'contract-any-process',
      from: 'app/packages/settings/contract.ts',
      to: 'app/packages/settings/lib/field.ts',
    },
  ]);
});

test('a contract reaches zod, other contracts, kit entries and the localization messages', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/contract.ts',
    [
      "import { z } from 'zod';",
      "import { workflow } from '../dispatch/contract';",
      "import { readField } from '../kit/read-field';",
      "import { encodeMessage } from '../localization/messages';",
      'export const schema = z.object({ workflow: readField(workflow) }, { error: encodeMessage() });',
    ].join('\n'),
  );
  await f.write('app/packages/dispatch/contract.ts', "import { z } from 'zod';\nexport const workflow = z.string();");
  await f.write('app/packages/kit/read-field.ts', 'export const readField = <T>(field: T) => field;');
  await f.write(
    'app/packages/localization/messages.ts',
    "import { english } from './lib/locales/en';\nexport const encodeMessage = () => english;",
  );
  await f.write('app/packages/localization/lib/locales/en.ts', "export const english = 'message';");

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test('a contract reaches zod installed in the project, as a fresh install lays it out', async context => {
  const f = await fixture(context);
  await f.write('node_modules/zod/package.json', '{ "name": "zod", "main": "index.cjs" }');
  await f.write('node_modules/zod/index.cjs', 'exports.z = {};');
  await f.write('app/packages/settings/contract.ts', "import { z } from 'zod';\nexport const schema = z;");

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test('a main-process entry that reaches React fails', async context => {
  const f = await fixture(context);
  await f.write('app/packages/settings/main.ts', "import { label } from './lib/label';\nexport { label };");
  await f.write(
    'app/packages/settings/lib/label.tsx',
    "import type { ReactNode } from 'react';\nexport const label: ReactNode = null;",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.match(
    violations(result.stdout).join('\n'),
    /^main-process: app\/packages\/settings\/main\.ts → app\/packages\/settings\/lib\/label\.tsx → \S*react\S*$/m,
  );
});

test('a registered standalone-process entry uses Node without being taken for a renderer or contract', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/persistence/worker.ts',
    "import { parentPort } from 'node:worker_threads';\nimport { open } from './lib/database';\nexport const port = parentPort ?? open;",
  );
  await f.write(
    'app/packages/persistence/lib/database.ts',
    "import { DatabaseSync } from 'node:sqlite';\nexport const open = DatabaseSync;",
  );
  await f.write(
    'app/packages/persistence/main.ts',
    "import { Worker } from 'node:worker_threads';\nexport const start = Worker;",
  );

  const result = f.run();

  assert.equal(result.status, 0, result.stdout);
});

test('a registered standalone-process entry that reaches React fails like a main-process entry', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/agent-status/claude-reporter.ts',
    "import { createElement } from 'react';\nexport const report = createElement;",
  );

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.match(
    violations(result.stdout).join('\n'),
    /^main-process: app\/packages\/agent-status\/claude-reporter\.ts → \S*react\S*$/m,
  );
});

test('a package that imports a package in a higher layer or in its own layer fails', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/runs/contract.ts',
    "import { order } from '../dispatch/contract';\nexport const run = order;",
  );
  await f.write('app/packages/dispatch/contract.ts', 'export const order = 1;');
  await f.write(
    'app/packages/forge/contract.ts',
    "import { status } from '../agent-status/contract';\nexport const forge = status;",
  );
  await f.write('app/packages/agent-status/contract.ts', 'export const status = 1;');

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    { rule: 'package-layers', from: 'app/packages/forge/contract.ts', to: 'app/packages/agent-status/contract.ts' },
    { rule: 'package-layers', from: 'app/packages/runs/contract.ts', to: 'app/packages/dispatch/contract.ts' },
  ]);
});

test('a package that imports a composition root fails', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/dispatch/main.ts',
    "import type { ProjectView } from '../../snapshot';\nexport type Project = ProjectView;",
  );
  await f.write('app/snapshot.ts', 'export type ProjectView = { id: string };');

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(reported(result.stdout), [
    { rule: 'composition-root', from: 'app/packages/dispatch/main.ts', to: 'app/snapshot.ts' },
  ]);
});

test('every file of a package missing from the layer table fails, whether it imports, is imported or stands alone', async context => {
  const f = await fixture(context);
  await f.write('app/packages/common/main.ts', "import { size } from '../kit/size';\nexport const shared = size;");
  await f.write('app/packages/kit/size.ts', 'export const size = 1;');
  await f.write('app/packages/common/alone.ts', 'export const alone = 1;');
  await f.write('app/packages/common/entry.ts', 'export const entry = 1;');
  await f.write('app/main/boot.ts', "import { entry } from '../packages/common/entry';\nexport const boot = entry;");

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(violations(result.stdout).sort(), [
    'package-in-layer-table: app/main/boot.ts → app/packages/common/entry.ts',
    'package-in-layer-table: app/packages/common/alone.ts',
    'package-in-layer-table: app/packages/common/main.ts → app/packages/kit/size.ts',
  ]);
});

test('a package missing from the layer table fails, naming it', async context => {
  const f = await fixture(context);
  await f.write('app/packages/common/contract.ts', 'export const shared = 1;');

  const result = f.run();

  assert.notEqual(result.status, 0, result.stdout);
  assert.deepEqual(violations(result.stdout), ['package-in-layer-table: app/packages/common/contract.ts']);
});
