import assert from 'node:assert/strict';
import test from 'node:test';
import { groupLinesByFile } from '../scripts/source-files.mjs';

test('lines are grouped under one slash-separated path whichever separator found them', () => {
  const found = groupLinesByFile([
    ['app\\main\\workbench.ts', 3],
    ['app/main/workbench.ts', 7],
    ['tests/panels.test.ts', 1],
  ]);

  assert.deepEqual(
    found,
    new Map([
      ['app/main/workbench.ts', [3, 7]],
      ['tests/panels.test.ts', [1]],
    ]),
  );
});
