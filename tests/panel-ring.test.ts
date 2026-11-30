import test from 'node:test';
import assert from 'node:assert/strict';
import { stepRing } from '../app/renderer/panels/panel-ring';

const residents = ['left', 'right'];
const tray = ['first-ephemeral', 'second-ephemeral'];

test('the ring walks the resident panels in layout order, then the tray left to right, and wraps', () => {
  const forward = ['left', 'right', 'first-ephemeral', 'second-ephemeral'].map(current =>
    stepRing({ residents, tray, current }, 1),
  );
  assert.deepEqual(forward, [
    { kind: 'locate', panelId: 'right' },
    { kind: 'expand', panelId: 'first-ephemeral' },
    { kind: 'expand', panelId: 'second-ephemeral' },
    { kind: 'locate', panelId: 'left' },
  ]);
  assert.deepEqual(stepRing({ residents, tray, current: 'left' }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
  assert.deepEqual(stepRing({ residents, tray, current: 'first-ephemeral' }, -1), { kind: 'locate', panelId: 'right' });
});

test('with nothing current the ring starts from before its first panel', () => {
  assert.deepEqual(stepRing({ residents, tray, current: undefined }, 1), { kind: 'locate', panelId: 'left' });
  assert.deepEqual(stepRing({ residents, tray, current: undefined }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
  assert.deepEqual(stepRing({ residents: [], tray, current: undefined }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
});

test('a ring of one panel stays on it and an empty ring has no step', () => {
  assert.deepEqual(stepRing({ residents: ['only'], tray: [], current: 'only' }, 1), { kind: 'stay' });
  assert.deepEqual(stepRing({ residents: [], tray: ['only'], current: 'only' }, -1), { kind: 'stay' });
  assert.equal(stepRing({ residents: [], tray: [], current: undefined }, 1), undefined);
});
