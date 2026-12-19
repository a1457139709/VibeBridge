import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

type KnownViolation = { rule: string; from: string; to: string };
type StoredViolation = { rule: { name: string }; from: string; to: string };

const toKnownViolation = ({ rule, from, to }: KnownViolation) => ({
  type: 'dependency',
  from,
  to,
  rule: { severity: 'error', name: rule },
});

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'dependencies');
  await mkdir(`${directory}/app`, { recursive: true });
  const write = async (file: string, source: string) => {
    await mkdir(dirname(`${directory}/${file}`), { recursive: true });
    await writeFile(`${directory}/${file}`, source);
  };
  const baselineFile = `${directory}/scripts/dependency-known-violations.json`;
  return {
    write,
    baseline: (violations: KnownViolation[]) =>
      write('scripts/dependency-known-violations.json', JSON.stringify(violations.map(toKnownViolation))),
    storedBaseline: async () =>
      JSON.parse(await readFile(baselineFile, 'utf8')).map(({ rule, from, to }: StoredViolation) => ({
        rule: rule.name,
        from,
        to,
      })),
    run: (...args: string[]) =>
      spawnSync(
        process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath,
        [resolve('scripts/check-dependencies.mjs'), ...args],
        {
          cwd: directory,
          encoding: 'utf8',
          timeout: 30000,
        },
      ),
  };
}

const reported = (stderr: string) =>
  [...stderr.matchAll(/^([a-z-]+): (\S+) → (?:.* → )?(\S+)$/gm)].map(([, rule, from, to]) => ({ rule, from, to }));

test('a file outside a package that imports a file inside the package fails, naming the rule and both files', async context => {
  const f = await fixture(context);
  await f.write(
    'app/renderer/menu.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const menu = order;",
  );
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
    { rule: 'entry-boundary', from: 'app/renderer/menu.ts', to: 'app/packages/dispatch/lib/order.ts' },
  ]);
});

test('files import a package through its root files, and files inside one package import each other freely', async context => {
  const f = await fixture(context);
  await f.write(
    'app/renderer/menu.ts',
    "import { order } from '../packages/dispatch/contract';\nexport const menu = order;",
  );
  await f.write('app/packages/dispatch/contract.ts', "import { order } from './lib/order';\nexport { order };");
  await f.write(
    'app/packages/dispatch/lib/order.ts',
    "import { step } from './steps/step';\nexport const order = step;",
  );
  await f.write('app/packages/dispatch/lib/steps/step.ts', 'export const step = 1;');

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test("a package's test that imports the package's own implementation fails", async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');
  await f.write(
    'app/packages/dispatch/tests/order.test.ts',
    "import { order } from '../lib/order';\nexport { order };",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
    {
      rule: 'tests-through-entries',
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

  assert.equal(result.status, 0, result.stderr);
});

test('two files that import each other fail as one cycle, naming the files around it', async context => {
  const f = await fixture(context);
  await f.write('app/main/dispatch.ts', "import { store } from './dispatch-storage';\nexport const dispatch = store;");
  await f.write(
    'app/main/dispatch-storage.ts',
    "import { dispatch } from './dispatch';\nexport const store = () => dispatch;",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /^no-cycle: app\/main\/dispatch-storage\.ts → app\/main\/dispatch\.ts → app\/main\/dispatch-storage\.ts$/m,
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

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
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

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
    { rule: 'renderer-process', from: 'app/packages/settings/renderer.tsx', to: 'app/packages/projects/main.ts' },
  ]);
});

test('a contract that reaches a third-party library other than zod fails', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/contract.ts',
    "import { z } from 'zod';\nimport { parse } from './lib/toml';\nexport const schema = z.string().transform(parse);",
  );
  await f.write('app/packages/settings/lib/toml.ts', "import { parse } from 'smol-toml';\nexport { parse };");

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    reported(result.stderr).map(({ rule, from }) => ({ rule, from })),
    [{ rule: 'contract-any-process', from: 'app/packages/settings/contract.ts' }],
  );
  assert.match(result.stderr, /^contract-any-process: .* → app\/packages\/settings\/lib\/toml\.ts → \S*smol-toml\S*$/m);
});

test('a contract reaches zod and other contracts', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/settings/contract.ts',
    "import { z } from 'zod';\nimport { workflow } from '../dispatch/contract';\nexport const schema = z.object({ workflow });",
  );
  await f.write('app/packages/dispatch/contract.ts', "import { z } from 'zod';\nexport const workflow = z.string();");

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('a main-process entry that reaches React fails', async context => {
  const f = await fixture(context);
  await f.write('app/packages/settings/main.ts', "import { label } from './lib/label';\nexport { label };");
  await f.write(
    'app/packages/settings/lib/label.tsx',
    "import type { ReactNode } from 'react';\nexport const label: ReactNode = null;",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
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

  assert.equal(result.status, 0, result.stderr);
});

test('a registered standalone-process entry that reaches React fails like a main-process entry', async context => {
  const f = await fixture(context);
  await f.write(
    'app/packages/agent-status/claude-reporter.ts',
    "import { createElement } from 'react';\nexport const report = createElement;",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^main-process: app\/packages\/agent-status\/claude-reporter\.ts → \S*react\S*$/m);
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

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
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

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [
    { rule: 'composition-root', from: 'app/packages/dispatch/main.ts', to: 'app/snapshot.ts' },
  ]);
});

test('a package missing from the layer table fails, naming it', async context => {
  const f = await fixture(context);
  await f.write('app/packages/common/contract.ts', 'export const shared = 1;');

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^app\/packages\/common is not in the layer table/m);
});

const menuIntoDispatch = {
  rule: 'entry-boundary',
  from: 'app/renderer/menu.ts',
  to: 'app/packages/dispatch/lib/order.ts',
};
const recordIntoDispatch = {
  rule: 'entry-boundary',
  from: 'app/renderer/record.ts',
  to: 'app/packages/dispatch/lib/order.ts',
};

async function writeMenuIntoDispatch(f: Awaited<ReturnType<typeof fixture>>) {
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');
  await f.write(
    'app/renderer/menu.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const menu = order;",
  );
}

test('a violation recorded in the baseline passes', async context => {
  const f = await fixture(context);
  await writeMenuIntoDispatch(f);
  await f.baseline([menuIntoDispatch]);

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('a violation missing from the baseline fails while the recorded ones pass', async context => {
  const f = await fixture(context);
  await writeMenuIntoDispatch(f);
  await f.write(
    'app/renderer/record.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const record = order;",
  );
  await f.baseline([menuIntoDispatch]);

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(reported(result.stderr), [recordIntoDispatch]);
});

test('a fixed violation still in the baseline fails, naming it and the update command', async context => {
  const f = await fixture(context);
  await writeMenuIntoDispatch(f);
  await f.baseline([menuIntoDispatch, recordIntoDispatch]);

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /npm run check:dependencies -- --update/);
  assert.match(result.stderr, /^entry-boundary: app\/renderer\/record\.ts → app\/packages\/dispatch\/lib\/order\.ts$/m);
  assert.doesNotMatch(result.stderr, /menu\.ts/);
});

test('--update drops fixed violations from the baseline and never adds new ones', async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/lib/order.ts', 'export const order = 1;');
  await f.write(
    'app/renderer/record.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const record = order;",
  );
  await f.write(
    'app/renderer/history.ts',
    "import { order } from '../packages/dispatch/lib/order';\nexport const history = order;",
  );
  await f.baseline([menuIntoDispatch, recordIntoDispatch]);

  const result = f.run('--update');

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(await f.storedBaseline(), [recordIntoDispatch]);
  assert.deepEqual(
    reported(result.stderr).map(({ from }) => from),
    ['app/renderer/history.ts'],
  );
});
