import assert from 'node:assert/strict';
import test from 'node:test';
import { dropPanelIntoLayout, buildLayoutBoxes } from '../app/shared/layout';
import type { Layout } from '../app/shared/model';

const boxes = (layout: Layout | null) => Object.fromEntries(buildLayoutBoxes(layout).boxesByPanelId);

test('splitting a side of a target panel halves it with the dropped panel on that side', () => {
  const layout: Layout = { axis: 'row', ratio: 0.5, first: { panel: 'a' }, second: { panel: 'b' } };
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'split', panelId: 'b', side: 'right' })), {
    a: { x: 0, y: 0, width: 0.5, height: 1 },
    b: { x: 0.5, y: 0, width: 0.25, height: 1 },
    new: { x: 0.75, y: 0, width: 0.25, height: 1 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'split', panelId: 'b', side: 'left' })), {
    a: { x: 0, y: 0, width: 0.5, height: 1 },
    new: { x: 0.5, y: 0, width: 0.25, height: 1 },
    b: { x: 0.75, y: 0, width: 0.25, height: 1 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'split', panelId: 'a', side: 'top' })), {
    new: { x: 0, y: 0, width: 0.5, height: 0.5 },
    a: { x: 0, y: 0.5, width: 0.5, height: 0.5 },
    b: { x: 0.5, y: 0, width: 0.5, height: 1 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'split', panelId: 'a', side: 'bottom' })), {
    a: { x: 0, y: 0, width: 0.5, height: 0.5 },
    new: { x: 0, y: 0.5, width: 0.5, height: 0.5 },
    b: { x: 0.5, y: 0, width: 0.5, height: 1 },
  });
});

test('swapping exchanges a rearranged panel with the target, and a panel from outside takes the target place', () => {
  const layout: Layout = {
    axis: 'row',
    ratio: 0.25,
    first: { panel: 'a' },
    second: { axis: 'column', ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  };
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'a', { kind: 'swap', panelId: 'c' })), {
    c: { x: 0, y: 0, width: 0.25, height: 1 },
    b: { x: 0.25, y: 0, width: 0.75, height: 0.5 },
    a: { x: 0.25, y: 0.5, width: 0.75, height: 0.5 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'swap', panelId: 'b' })), {
    a: { x: 0, y: 0, width: 0.25, height: 1 },
    new: { x: 0.25, y: 0, width: 0.75, height: 0.5 },
    c: { x: 0.25, y: 0.5, width: 0.75, height: 0.5 },
  });
});

test('filling a side of the layout area puts the dropped panel along that whole side and the rest on the other side', () => {
  const layout: Layout = { axis: 'row', ratio: 0.5, first: { panel: 'a' }, second: { panel: 'b' } };
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'fill', side: 'top' })), {
    new: { x: 0, y: 0, width: 1, height: 0.5 },
    a: { x: 0, y: 0.5, width: 0.5, height: 0.5 },
    b: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'fill', side: 'bottom' })), {
    a: { x: 0, y: 0, width: 0.5, height: 0.5 },
    b: { x: 0.5, y: 0, width: 0.5, height: 0.5 },
    new: { x: 0, y: 0.5, width: 1, height: 0.5 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'fill', side: 'left' })), {
    new: { x: 0, y: 0, width: 0.5, height: 1 },
    a: { x: 0.5, y: 0, width: 0.25, height: 1 },
    b: { x: 0.75, y: 0, width: 0.25, height: 1 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'new', { kind: 'fill', side: 'right' })), {
    a: { x: 0, y: 0, width: 0.25, height: 1 },
    b: { x: 0.25, y: 0, width: 0.25, height: 1 },
    new: { x: 0.5, y: 0, width: 0.5, height: 1 },
  });
});

test('a panel dropped into an empty layout occupies the whole layout area', () => {
  assert.deepEqual(boxes(dropPanelIntoLayout(null, 'new', { kind: 'fill', side: 'left' })), {
    new: { x: 0, y: 0, width: 1, height: 1 },
  });
});

test('rearranging a resident panel removes it from its place before placing it', () => {
  const layout: Layout = { axis: 'row', ratio: 0.5, first: { panel: 'a' }, second: { panel: 'b' } };
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'b', { kind: 'fill', side: 'top' })), {
    b: { x: 0, y: 0, width: 1, height: 0.5 },
    a: { x: 0, y: 0.5, width: 1, height: 0.5 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout(layout, 'a', { kind: 'split', panelId: 'b', side: 'bottom' })), {
    b: { x: 0, y: 0, width: 1, height: 0.5 },
    a: { x: 0, y: 0.5, width: 1, height: 0.5 },
  });
  const three: Layout = {
    axis: 'column',
    ratio: 0.5,
    first: { panel: 'a' },
    second: { axis: 'row', ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  };
  assert.deepEqual(boxes(dropPanelIntoLayout(three, 'a', { kind: 'split', panelId: 'c', side: 'right' })), {
    b: { x: 0, y: 0, width: 0.5, height: 1 },
    c: { x: 0.5, y: 0, width: 0.25, height: 1 },
    a: { x: 0.75, y: 0, width: 0.25, height: 1 },
  });
  assert.deepEqual(boxes(dropPanelIntoLayout({ panel: 'a' }, 'a', { kind: 'fill', side: 'right' })), {
    a: { x: 0, y: 0, width: 1, height: 1 },
  });
});
