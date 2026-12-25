import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseResidentSlot } from '../app/renderer/workspace/layout-slots';

const topLeft = { x: 0, y: 0, width: 0.5, height: 0.5 };
const topRight = { x: 0.5, y: 0, width: 0.5, height: 1 };
const bottomLeft = { x: 0, y: 0.5, width: 0.5, height: 0.5 };
const slots = (view: Parameters<typeof chooseResidentSlot>[2]) => ({
  'top-left': chooseResidentSlot('top-left', topLeft, view),
  'top-right': chooseResidentSlot('top-right', topRight, view),
  'bottom-left': chooseResidentSlot('bottom-left', bottomLeft, view),
});

test('with no tray panel expanded every resident panel is shown', () => {
  assert.deepEqual(slots({ maximizedPanelId: undefined, ephemeralPanelExpanded: false }), {
    'top-left': 'shown',
    'top-right': 'shown',
    'bottom-left': 'shown',
  });
  assert.deepEqual(slots({ maximizedPanelId: 'bottom-left', ephemeralPanelExpanded: false }), {
    'top-left': 'shown',
    'top-right': 'shown',
    'bottom-left': 'shown',
  });
});

test('an expanded tray panel reveals the top row of the layout and covers the rest', () => {
  assert.deepEqual(slots({ maximizedPanelId: undefined, ephemeralPanelExpanded: true }), {
    'top-left': 'revealed',
    'top-right': 'revealed',
    'bottom-left': 'covered',
  });
});

test('over a maximized resident panel an expanded tray panel reveals only that panel', () => {
  assert.deepEqual(slots({ maximizedPanelId: 'bottom-left', ephemeralPanelExpanded: true }), {
    'top-left': 'covered',
    'top-right': 'covered',
    'bottom-left': 'revealed',
  });
});
