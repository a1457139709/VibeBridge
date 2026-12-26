import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

const promise = (body: string) => `new Promise(${body})`;

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'test-waits');
  await mkdir(`${directory}/tests`);
  return {
    write: async (file: string, source: string) => {
      await mkdir(dirname(`${directory}/${file}`), { recursive: true });
      await writeFile(`${directory}/${file}`, source);
    },
    run: () =>
      spawnSync(process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath, [resolve('scripts/check-test-waits.mjs')], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 10000,
      }),
  };
}

test('test wait checks reject waiting a fixed time or a fixed number of frames, in code and in evaluated scripts', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/fixed-waits.test.ts',
    [
      `await ${promise('resolve => setTimeout(resolve, 300)')};`,
      `await evaluate('${promise('resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))')}');`,
      `await ${promise('done => { setTimeout(done, 50); }')};`,
      `const frames = \`${promise('resolve => requestAnimationFrame(() => setTimeout(resolve))')}\`;`,
    ].join('\n'),
  );
  await f.write(
    'tests/desktop/support/frame-wait.cjs',
    `module.exports = evaluate => evaluate('${promise('r => requestAnimationFrame(r)')}');`,
  );
  await f.write(
    'app/packages/forge/tests/fixed-wait.test.ts',
    `await ${promise('resolve => setTimeout(resolve, 300)')};`,
  );
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  for (const line of [1, 2, 3, 4])
    assert.ok(result.stderr.includes(`tests/fixed-waits.test.ts:${line}:`), result.stderr);
  assert.ok(result.stderr.includes('tests/desktop/support/frame-wait.cjs:1:'), result.stderr);
  assert.ok(result.stderr.includes('app/packages/forge/tests/fixed-wait.test.ts:1:'), result.stderr);
});

test('test wait checks allow polling inside until, frame stubs, timeouts that reject, and fixture behaviour', async context => {
  const f = await fixture(context);
  await f.write(
    'tests/desktop/support/polling-until.cjs',
    [
      'module.exports = async function until(check) {',
      `  while (!(await check())) await ${promise('resolve => setTimeout(resolve, 30)')};`,
      '};',
    ].join('\n'),
  );
  await f.write(
    'tests/allowed-timers.test.ts',
    [
      'async function until(check: () => boolean) {',
      `  while (!check()) await ${promise('resolve => setTimeout(resolve, 20)')};`,
      '}',
      `const poll = { until: async (check: () => boolean) => { while (!check()) await ${promise('resolve => setTimeout(resolve, 20)')}; } };`,
      `const limit = ${promise("(_resolve, reject) => { setTimeout(() => reject(new Error('no answer')), 2000); }")};`,
      `const settled = () => ${promise('resolve => setImmediate(resolve)')};`,
    ].join('\n'),
  );
  await f.write(
    'tests/components/frame-stub.test.tsx',
    'Object.assign(window, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });',
  );
  await f.write('tests/fixtures/delayed-cli.cjs', `await ${promise('resolve => setTimeout(resolve, command.delay)')};`);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test("test wait checks cover a package's own tests, and leave its implementation alone", async context => {
  const f = await fixture(context);
  const wait = `await ${promise('resolve => setTimeout(resolve, 300)')};`;
  await f.write('app/packages/agent-status/tests/fixed-wait.test.ts', wait);
  await f.write('app/packages/agent-status/lib/delay.ts', wait);
  const result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stderr.includes('app/packages/agent-status/tests/fixed-wait.test.ts:1:'), result.stderr);
  assert.ok(!result.stderr.includes('lib/delay.ts'), result.stderr);
});
