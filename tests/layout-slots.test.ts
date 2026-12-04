import test from 'node:test';
import assert from 'node:assert/strict';
import { residentSlot } from '../app/renderer/workspace/layout-slots';

const topLeft = { x: 0, y: 0, width: 0.5, height: 0.5 };
const topRight = { x: 0.5, y: 0, width: 0.5, height: 1 };
const bottomLeft = { x: 0, y: 0.5, width: 0.5, height: 0.5 };
const slots = (view: Parameters<typeof residentSlot>[2]) => ({
  'top-left': residentSlot('top-left', topLeft, view),
  'top-right': residentSlot('top-right', topRight, view),
  'bottom-left': residentSlot('bottom-left', bottomLeft, view),
});

test('with no tray panel expanded every resident panel is shown', () => {
  assert.deepEqual(slots({ maximized: undefined, ephemeralPanelExpanded: false }), {
    'top-left': 'shown',
    'top-right': 'shown',
    'bottom-left': 'shown',
  });
  assert.deepEqual(slots({ maximized: 'bottom-left', ephemeralPanelExpanded: false }), {
    'top-left': 'shown',
    'top-right': 'shown',
    'bottom-left': 'shown',
  });
});

test('an expanded tray panel reveals the top row of the layout and covers the rest', () => {
  assert.deepEqual(slots({ maximized: undefined, ephemeralPanelExpanded: true }), {
    'top-left': 'revealed',
    'top-right': 'revealed',
    'bottom-left': 'covered',
  });
});

test('over a maximized resident panel an expanded tray panel reveals only that panel', () => {
  assert.deepEqual(slots({ maximized: 'bottom-left', ephemeralPanelExpanded: true }), {
    'top-left': 'covered',
    'top-right': 'covered',
    'bottom-left': 'revealed',
  });
});
