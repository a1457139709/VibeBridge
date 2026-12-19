import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangePanels, Axis, buildLayoutBoxes, DefaultLayout, parseLayout, type Layout } from '../contract';

test('nested layout coordinates preserve spatial relationships and invalid saves are rejected', () => {
  const layout = {
    axis: Axis.row,
    ratio: 0.25,
    first: { panel: 'a' },
    second: {
      axis: Axis.column,
      ratio: 0.5,
      first: { panel: 'b' },
      second: { panel: 'c' },
    },
  };
  assert.deepEqual(
    [...buildLayoutBoxes(layout).panels],
    [
      ['a', { x: 0, y: 0, width: 0.25, height: 1 }],
      ['b', { x: 0.25, y: 0, width: 0.75, height: 0.5 }],
      ['c', { x: 0.25, y: 0.5, width: 0.75, height: 0.5 }],
    ],
  );
  const panels = ['a', 'b', 'c'].map(id => ({ id }));
  assert.deepEqual(parseLayout(layout, panels), layout);
  assert.equal(parseLayout(null, []), null);
  for (const ratio of [0, 1, -0.1, NaN, Infinity])
    assert.throws(() => parseLayout({ ...layout, ratio }, panels), /layoutInvalid/);
  for (const invalid of [
    'row',
    { ...layout, axis: 'diagonal' },
    { ...layout, first: { panel: 'a', size: 1 } },
    { ...layout, weight: 1 },
    undefined,
  ])
    assert.throws(() => parseLayout(invalid, panels), /layoutInvalid/);
  const nested = (depth: number) => {
    const ids = Array.from({ length: depth }, (_, level) => `p${level}`);
    return {
      layout: ids.reduce<Layout>((node, id) => ({ axis: Axis.row, ratio: 0.5, first: node, second: { panel: id } }), {
        panel: 'innermost',
      }),
      panels: ['innermost', ...ids].map(id => ({ id })),
    };
  };
  const deepest = nested(10),
    tooDeep = nested(11);
  assert.doesNotThrow(() => parseLayout(deepest.layout, deepest.panels));
  assert.throws(() => parseLayout(tooDeep.layout, tooDeep.panels), /layoutInvalid/);
  assert.throws(() => parseLayout({ ...layout, first: { panel: 'b' } }, panels), /layoutMismatch/);
  assert.throws(() => parseLayout(null, panels), /layoutMismatch/);
  assert.equal(arrangePanels([]), null);
  assert.deepEqual(arrangePanels(['a']), { panel: 'a' });
  assert.deepEqual(arrangePanels(['a', 'b'], DefaultLayout.column), {
    axis: Axis.column,
    ratio: 0.5,
    first: { panel: 'a' },
    second: { panel: 'b' },
  });
  assert.deepEqual(arrangePanels(['a', 'b', 'c']), {
    axis: Axis.column,
    ratio: 0.58,
    first: { panel: 'a' },
    second: { axis: Axis.row, ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  });
});
