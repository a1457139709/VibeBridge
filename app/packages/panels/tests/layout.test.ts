import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangePanels, buildLayoutBoxes, layoutSchema, type Layout } from '../layout';

test('nested layout coordinates preserve spatial relationships', () => {
  const layout: Layout = {
    axis: 'row',
    ratio: 0.25,
    first: { panel: 'a' },
    second: { axis: 'column', ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  };
  assert.deepEqual(
    [...buildLayoutBoxes(layout).boxesByPanelId],
    [
      ['a', { x: 0, y: 0, width: 0.25, height: 1 }],
      ['b', { x: 0.25, y: 0, width: 0.75, height: 0.5 }],
      ['c', { x: 0.25, y: 0.5, width: 0.75, height: 0.5 }],
    ],
  );
});

test('a layout is a tree of panels and splits with ratios between 0 and 1, at most ten splits deep', () => {
  const layout = { axis: 'row', ratio: 0.25, first: { panel: 'a' }, second: { panel: 'b' } };
  const isLayout = (value: unknown) => layoutSchema.safeParse(value).success;
  assert.deepEqual(layoutSchema.parse(layout), layout);
  for (const ratio of [0, 1, -0.1, NaN, Infinity]) assert.equal(isLayout({ ...layout, ratio }), false);
  for (const invalid of [
    'row',
    { ...layout, axis: 'diagonal' },
    { ...layout, first: { panel: 'a', size: 1 } },
    { ...layout, weight: 1 },
    undefined,
  ])
    assert.equal(isLayout(invalid), false);
  const nested = (depth: number) =>
    Array.from({ length: depth }, (_, level) => `p${level}`).reduce<Layout>(
      (node, id) => ({ axis: 'row', ratio: 0.5, first: node, second: { panel: id } }),
      { panel: 'innermost' },
    );
  assert.equal(isLayout(nested(10)), true);
  assert.equal(isLayout(nested(11)), false);
});

test('panels are arranged automatically or along the preferred axis', () => {
  assert.equal(arrangePanels([]), null);
  assert.deepEqual(arrangePanels(['a']), { panel: 'a' });
  assert.deepEqual(arrangePanels(['a', 'b'], 'column'), {
    axis: 'column',
    ratio: 0.5,
    first: { panel: 'a' },
    second: { panel: 'b' },
  });
  assert.deepEqual(arrangePanels(['a', 'b', 'c']), {
    axis: 'column',
    ratio: 0.58,
    first: { panel: 'a' },
    second: { axis: 'row', ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  });
});
