import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { testDirectory } from './support/directory';

const tsconfig = {
  compilerOptions: {
    target: 'ES2023',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  },
  include: ['app', 'tests'],
};

const dispatchMethodModule = [
  "import { z } from 'zod';",
  "export const dispatchMethodSchema = z.enum(['submit', 'fill']);",
  'export type DispatchMethod = z.infer<typeof dispatchMethodSchema>;',
  'export const DispatchMethod = dispatchMethodSchema.enum;',
  'export const parseDispatchMethod = (value: unknown) => dispatchMethodSchema.parse(value);',
].join('\n');

async function fixture(context: TestContext) {
  const directory = await testDirectory(context, 'value-literals');
  await writeFile(`${directory}/tsconfig.json`, JSON.stringify(tsconfig));
  return {
    write: async (file: string, source: string) => {
      await mkdir(dirname(`${directory}/${file}`), { recursive: true });
      await writeFile(`${directory}/${file}`, source);
    },
    run: () =>
      spawnSync(process.env.VIBEBRIDGE_TEST_NODE ?? process.execPath, [resolve('scripts/check-value-literals.mjs')], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 30000,
      }),
  };
}

test('the value literal check rejects a value of a z.enum set compared outside its module, naming the constant to use', async context => {
  const f = await fixture(context);
  await f.write('app/shared/dispatch-method.ts', dispatchMethodModule);
  await f.write(
    'app/main/dispatch.ts',
    [
      "import type { DispatchMethod } from '../shared/dispatch-method';",
      "export const fills = (method: DispatchMethod) => method === 'fill';",
      "export const named = (name: string) => name === 'fill';",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^app\/main\/dispatch\.ts:2:\d+: 'fill' → DispatchMethod\.fill$/m);
  assert.doesNotMatch(result.stderr, /dispatch\.ts:3:/);
});

test('the value literal check rejects a set value in a case, an array element, an argument, an initial value, a return value and a property value', async context => {
  const f = await fixture(context);
  await f.write('app/shared/dispatch-method.ts', dispatchMethodModule);
  await f.write(
    'app/renderer/menu.ts',
    [
      "import type { DispatchMethod } from '../shared/dispatch-method';",
      'export function label(method: DispatchMethod) {',
      '  switch (method) {',
      "    case 'fill':",
      '      return 1;',
      '  }',
      '  return 0;',
      '}',
      "export const order: DispatchMethod[] = ['submit'];",
      'const send = (method: DispatchMethod) => method;',
      "send('fill');",
      "export const initial: DispatchMethod = 'submit';",
      "export const inverted = (): DispatchMethod => 'fill';",
      "export const command: { method: DispatchMethod } = { method: 'fill' };",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  for (const line of [4, 9, 11, 12, 13, 14])
    assert.match(result.stderr, new RegExp(`^app/renderer/menu\\.ts:${line}:`, 'm'));
});

test('the value literal check passes mapping keys, the defining module and discriminant kinds whose set equals a z.enum set', async context => {
  const f = await fixture(context);
  await f.write(
    'app/shared/dispatch-method.ts',
    [
      dispatchMethodModule,
      "export const invert = (method: DispatchMethod) => (method === 'submit' ? 'fill' : 'submit');",
    ].join('\n'),
  );
  await f.write(
    'app/shared/panel-side.ts',
    [
      "import { z } from 'zod';",
      "export const panelSideSchema = z.enum(['new', 'existing']);",
      'export type PanelSide = z.infer<typeof panelSideSchema>;',
      'export const PanelSide = panelSideSchema.enum;',
      'export const parsePanelSide = (value: unknown) => panelSideSchema.parse(value);',
    ].join('\n'),
  );
  await f.write(
    'app/main/dispatch.ts',
    [
      "import { z } from 'zod';",
      "import type { DispatchMethod } from '../shared/dispatch-method';",
      "export const labels = { submit: 'Submit', fill: 'Fill' } satisfies Record<DispatchMethod, string>;",
      'export const dispatchPanelSchema = z.discriminatedUnion("kind", [',
      "  z.object({ kind: z.literal('new'), panelType: z.string() }),",
      "  z.object({ kind: z.literal('existing'), panelId: z.string() }),",
      ']);',
      'export type DispatchPanel = z.infer<typeof dispatchPanelSchema>;',
      "export const fresh: DispatchPanel = { kind: 'new', panelType: 'codex' };",
      "export const isNew = (panel: DispatchPanel) => panel.kind === 'new';",
      'export function describe(panel: DispatchPanel) {',
      '  switch (panel.kind) {',
      "    case 'existing':",
      '      return panel.panelId;',
      '  }',
      '  return panel.panelType;',
      '}',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('the value literal check rejects a z.enum that is not a top-level <name>Schema exporting its type and values', async context => {
  const f = await fixture(context);
  await f.write(
    'app/shared/forge.ts',
    [
      "import { z } from 'zod';",
      "export const mergeSchema = z.object({ method: z.enum(['merge', 'squash']) });",
      "export const listStates = z.enum(['open', 'closed']);",
      "export const reasonSchema = z.enum(['completed', 'notPlanned']);",
      'export type Reason = z.infer<typeof reasonSchema>;',
      "const tabs = ['issues', 'pullRequests'] as const;",
      'export const tabSchema = z.enum(tabs);',
      'export type Tab = z.infer<typeof tabSchema>;',
      'export const Tab = tabSchema.enum;',
      'export const listSchema = z.object({ tab: z.enum(tabSchema.options) });',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  for (const line of [2, 3, 4, 7, 10]) assert.match(result.stderr, new RegExp(`^app/shared/forge\\.ts:${line}:`, 'm'));
});

test('the value literal check passes a schema derived from registry keys and a z.enum of another schema options with its own error', async context => {
  const f = await fixture(context);
  await f.write('app/shared/dispatch-method.ts', dispatchMethodModule);
  await f.write(
    'app/shared/panel-types.ts',
    [
      "import { z } from 'zod';",
      'const panelTypeDefinitions = { codex: { title: 1 }, terminal: { title: 2 } };',
      'type PanelTypeKey = keyof typeof panelTypeDefinitions;',
      'const isPanelType = (key: string): key is PanelTypeKey => Object.hasOwn(panelTypeDefinitions, key);',
      'export const panelTypeSchema = z.enum(Object.keys(panelTypeDefinitions).filter(isPanelType));',
      'export type PanelType = z.infer<typeof panelTypeSchema>;',
      'export const PanelType = panelTypeSchema.enum;',
      'export const panelTypes = panelTypeSchema.options;',
    ].join('\n'),
  );
  await f.write(
    'app/shared/settings.ts',
    [
      "import { z } from 'zod';",
      "import { dispatchMethodSchema } from './dispatch-method';",
      "export const commandSchema = z.object({ method: z.enum(dispatchMethodSchema.options, { error: 'invalid' }) });",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('the value literal check rejects an exported string array as const and passes unexported and non-string ones', async context => {
  const f = await fixture(context);
  await f.write(
    'app/shared/model.ts',
    [
      "export const languages = ['en', 'zh-CN'] as const;",
      "export const attentionStates = ['done', 'error'] as const satisfies readonly string[];",
      "const sidebarIds = ['navigation', 'forgeSidebar'] as const;",
      'export const sizes = [1, 2] as const;',
      "export const names = ['a', 'b'];",
      'export const firstSidebar = sidebarIds[0];',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  for (const line of [1, 2]) assert.match(result.stderr, new RegExp(`^app/shared/model\\.ts:${line}:`, 'm'));
  for (const line of [3, 4, 5]) assert.doesNotMatch(result.stderr, new RegExp(`^app/shared/model\\.ts:${line}:`, 'm'));
});

test('the value literal check counts violations by rule and directory under app only, package tests left out', async context => {
  const f = await fixture(context);
  await f.write('app/shared/dispatch-method.ts', dispatchMethodModule);
  await f.write('app/shared/model.ts', "export const languages = ['en', 'zh-CN'] as const;");
  await f.write(
    'app/main/dispatch.ts',
    [
      "import { z } from 'zod';",
      "import type { DispatchMethod } from '../shared/dispatch-method';",
      "export const fills = (method: DispatchMethod) => method === 'fill' || method !== 'submit';",
      "export const reasonSchema = z.object({ reason: z.enum(['completed', 'notPlanned']) });",
    ].join('\n'),
  );
  await f.write(
    'app/packages/forge/merge.ts',
    "import type { DispatchMethod } from '../../shared/dispatch-method';\nexport const initial: DispatchMethod = 'fill';",
  );
  await f.write(
    'tests/dispatch.test.ts',
    "import type { DispatchMethod } from '../app/shared/dispatch-method';\nexport const initial: DispatchMethod = 'fill';",
  );
  await f.write(
    'app/packages/forge/tests/merge.test.ts',
    "import type { DispatchMethod } from '../../../shared/dispatch-method';\nexport const initial: DispatchMethod = 'fill';",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  for (const count of [
    'z.enum definitions in app/main: 1',
    'value literals in app/main: 2',
    'value literals in app/packages/forge: 1',
    'string arrays in app/shared: 1',
    'total: 5',
  ]) {
    assert.match(result.stderr, new RegExp(`^${count.replaceAll('.', '\\.')}$`, 'm'));
  }
});

const appearanceModule = [
  "import { z } from 'zod';",
  "export const themeSchema = z.enum(['system', 'dark', 'light']);",
  'export type Theme = z.infer<typeof themeSchema>;',
  'export const Theme = themeSchema.enum;',
  "export const coexistenceSchema = z.enum(['squeeze', 'overlay']);",
  'export type Coexistence = z.infer<typeof coexistenceSchema>;',
  'export const Coexistence = coexistenceSchema.enum;',
  'export const themes = themeSchema.options;',
  'export const coexistences = coexistenceSchema.options;',
].join('\n');

test('the value literal check rejects a const array listing a z.enum set, naming its options or constants in the array order', async context => {
  const f = await fixture(context);
  await f.write('app/shared/appearance.ts', appearanceModule);
  await f.write(
    'app/renderer/settings.ts',
    [
      "export const themes = (['system', 'dark', 'light'] as const).map(theme => theme);",
      "export const sides = (['overlay', 'squeeze'] as const).map(side => side);",
      "export const someThemes = (['dark', 'system'] as const).map(theme => theme);",
      "export const words = (['overlay', 'squeeze', 'other'] as const).map(word => word);",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /^app\/renderer\/settings\.ts:1:\d+: \['system', 'dark', 'light'\] → themeSchema\.options$/m,
  );
  assert.match(
    result.stderr,
    /^app\/renderer\/settings\.ts:2:\d+: \['overlay', 'squeeze'\] → \[Coexistence\.overlay, Coexistence\.squeeze\]$/m,
  );
  for (const line of [3, 4])
    assert.doesNotMatch(result.stderr, new RegExp(`^app/renderer/settings\\.ts:${line}:`, 'm'));
});

test('the value literal check rejects a const literal and a const array element whose expected type is a z.enum set', async context => {
  const f = await fixture(context);
  await f.write('app/shared/appearance.ts', appearanceModule);
  await f.write(
    'app/renderer/settings.ts',
    [
      "import type { Coexistence, Theme } from '../shared/appearance';",
      "export const initial = { theme: 'dark' as const } satisfies { theme: Theme };",
      "export const sides = (['overlay'] as const satisfies readonly Coexistence[]).map(side => side);",
      "export const loose = 'dark' as const;",
      "export const wider = (['dark', 'none'] as const satisfies readonly (Theme | 'none')[]).map(theme => theme);",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^app\/renderer\/settings\.ts:2:\d+: 'dark' → Theme\.dark$/m);
  assert.match(result.stderr, /^app\/renderer\/settings\.ts:3:\d+: 'overlay' → Coexistence\.overlay$/m);
  for (const line of [4, 5])
    assert.doesNotMatch(result.stderr, new RegExp(`^app/renderer/settings\\.ts:${line}:`, 'm'));
});

test('the value literal check rejects a z.enum used only as a type and through its constants, and passes one parsed, embedded or listed', async context => {
  const f = await fixture(context);
  await f.write(
    'app/shared/sets.ts',
    [
      "import { z } from 'zod';",
      "export const toneSchema = z.enum(['soft', 'loud']);",
      'export type Tone = z.infer<typeof toneSchema>;',
      'export const Tone = toneSchema.enum;',
      "export const sizeSchema = z.enum(['small', 'large']);",
      'export type Size = z.infer<typeof sizeSchema>;',
      'export const Size = sizeSchema.enum;',
      "export const shapeSchema = z.enum(['round', 'square']);",
      'export type Shape = z.infer<typeof shapeSchema>;',
      'export const Shape = shapeSchema.enum;',
      "export const colorSchema = z.enum(['red', 'blue']);",
      'export type Color = z.infer<typeof colorSchema>;',
      'export const Color = colorSchema.enum;',
    ].join('\n'),
  );
  await f.write(
    'app/main/use.ts',
    [
      "import { z } from 'zod';",
      "import { Tone, colorSchema, shapeSchema, sizeSchema } from '../shared/sets';",
      'export const quiet = Tone.soft;',
      'export const boxSchema = z.object({ size: sizeSchema });',
      'export const readShape = (value: unknown) => shapeSchema.parse(value);',
      'export const colors = colorSchema.options.map(color => color);',
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^app\/shared\/sets\.ts:2:\d+: toneSchema → type Tone = 'soft' \| 'loud'$/m);
  for (const line of [5, 8, 11]) assert.doesNotMatch(result.stderr, new RegExp(`^app/shared/sets\\.ts:${line}:`, 'm'));
});

test('the value literal check rejects a const mapping whose values are exactly a z.enum set, and passes one with other values', async context => {
  const f = await fixture(context);
  await f.write('app/shared/dispatch-method.ts', dispatchMethodModule);
  await f.write(
    'app/main/github.ts',
    [
      "export const dispatchMethod = { SUBMIT: 'submit', FILL: 'fill' } as const;",
      "export const reasons = { SUBMIT: 'submit', FILL: 'fill', DRAFT: 'draft' } as const;",
      "export const partial = { FILL: 'fill', NONE: null } as const;",
    ].join('\n'),
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /^app\/main\/github\.ts:1:\d+: \{ SUBMIT: 'submit', FILL: 'fill' \} → values DispatchMethod\.submit, DispatchMethod\.fill$/m,
  );
  for (const line of [2, 3]) assert.doesNotMatch(result.stderr, new RegExp(`^app/main/github\\.ts:${line}:`, 'm'));
});

const dispatchMethodLookalikes = [
  "type ItemField = 'submit' | 'fill';",
  "export const itemField: ItemField = 'fill';",
  "export const fields = (['submit', 'fill'] as const).map(field => field);",
  "export const fieldByName = { SUBMIT: 'submit', FILL: 'fill' } as const;",
].join('\n');

test('the value literal check passes values a package shares by coincidence with a set of a package it does not import', async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/methods.ts', dispatchMethodModule);
  await f.write('app/packages/forge/lib/fields.ts', dispatchMethodLookalikes);

  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
});

test('the value literal check rejects values of a set from the same package and from a package imported anywhere in the package', async context => {
  const f = await fixture(context);
  await f.write('app/packages/dispatch/methods.ts', dispatchMethodModule);
  await f.write('app/packages/dispatch/lib/fields.ts', dispatchMethodLookalikes);
  await f.write('app/packages/forge/lib/fields.ts', dispatchMethodLookalikes);
  await f.write(
    'app/packages/forge/index.ts',
    "import type { DispatchMethod } from '../dispatch/methods';\nexport const isMethod = (method: DispatchMethod | null) => method !== null;",
  );

  const result = f.run();

  assert.equal(result.status, 1, result.stderr);
  for (const file of ['app/packages/dispatch/lib/fields.ts', 'app/packages/forge/lib/fields.ts'])
    for (const line of [2, 3, 4]) assert.match(result.stderr, new RegExp(`^${file}:${line}:`, 'm'));
});
