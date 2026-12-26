import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'source-shape');
  return {
    write: async (file: string, source: string) => {
      await mkdir(dirname(`${directory}/${file}`), { recursive: true });
      await writeFile(`${directory}/${file}`, source);
    },
    run: () =>
      spawnSync(process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath, [resolve('scripts/check-source-shape.mjs')], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 10000,
      }),
  };
}

test("Workbench methods that only forward a call to a field's method fail; queued and combining methods pass", async context => {
  const f = await fixture(context);
  await f.write(
    'app/main/workbench.ts',
    `export class Workbench {
  sendInput(runId: string, data: string) { return this.runs.input(runId, data); }
  acknowledge(runId: string) { this.runs.acknowledgeOutput(runId, 1); }
  async flush(id: string) { await this.runs.flush(id); }
  closePanel(projectId: string, panelId: string) { return this.operation(() => this.panels.close(this.project(projectId), panelId)); }
  inspect(path: string) { return inspectDirectory(path, this.state.projects); }
  bound(projectId: string) {
    this.project(projectId);
    return this.bindings.forCall(projectId);
  }
}`,
  );
  await f.write(
    'app/main/project-panels.ts',
    `export class ProjectPanels {
  stop(project: Project) { return this.supervision.stopPanels(project.panels); }
}`,
  );
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /workbench\.ts:2: sendInput only forwards to this\.runs\.input/);
  assert.match(result.stderr, /workbench\.ts:3: acknowledge only forwards to this\.runs\.acknowledgeOutput/);
  assert.match(result.stderr, /workbench\.ts:4: flush only forwards to this\.runs\.flush/);
  assert.match(result.stderr, /callers call the feature module directly/);
  assert.doesNotMatch(result.stderr, /closePanel|inspect|bound|project-panels/);
});

const shallowBeyondBaseline = (stderr: string) =>
  [...stderr.matchAll(/^(\S+): (\d+) shallow functions, 0 allowed \(lines ([\d, ]+)\)$/gm)].map(
    ([, file, count, lines]) => ({ file, count: Number(count), lines: lines?.split(', ').map(Number) }),
  );

test('a module-local function whose body is one short call, called directly at most twice, fails beyond the baseline, package tests left out', async context => {
  const f = await fixture(context);
  await f.write('app/main/workbench.ts', 'export class Workbench {}\n');
  await f.write(
    'app/packages/rows/tests/rows.test.ts',
    'const parsed = (text: string) => JSON.parse(text);\nparsed();\n',
  );
  await f.write(
    'app/main/rows.ts',
    [
      'const parsed = (text: string) => JSON.parse(text);',
      'function deep(text: string) {',
      '  const trimmed = text.trim();',
      '  return JSON.parse(trimmed);',
      '}',
      'const passed = (text: string) => JSON.parse(text);',
      'const calledThrice = (text: string) => JSON.parse(text);',
      'export class Rows {',
      '  private read(text: string) { return parsed(text); }',
      '  load(text: string) { return [this.read(text), deep(text), [text].map(passed)]; }',
      '  many(text: string) { return [calledThrice(text), calledThrice(text), calledThrice(text)]; }',
      '}',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(shallowBeyondBaseline(result.stderr), [{ file: 'app/main/rows.ts', count: 2, lines: [1, 9] }]);
});

test('names that only share text with a shallow function do not count as its references', async context => {
  const f = await fixture(context);
  await f.write('app/main/workbench.ts', 'export class Workbench {}\n');
  await f.write(
    'app/main/rows.ts',
    [
      'const parsed = (text: string) => JSON.parse(text);',
      'export function shadowed(texts: string[]) {',
      '  const parsed = texts.map(text => text.trim());',
      '  return [parsed, parsed, parsed];',
      '}',
      'export const fields = (row: { parsed: string }) => ({ parsed: row.parsed, other: row.parsed });',
      'export class Rows {',
      '  private read(text: string) { return parsed(text); }',
      '  load(text: string, other: { read: string }) { return [this.read(text), other.read, other.read]; }',
      '}',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(shallowBeyondBaseline(result.stderr), [{ file: 'app/main/rows.ts', count: 2, lines: [1, 8] }]);
});
