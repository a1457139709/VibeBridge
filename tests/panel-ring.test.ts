import test from 'node:test';
import assert from 'node:assert/strict';
import { stepRing } from '../app/renderer/panels/panel-ring';

const residentPanelIds = ['left', 'right'];
const ephemeralPanelIds = ['first-ephemeral', 'second-ephemeral'];

test('the ring walks the resident panels in layout order, then the tray left to right, and wraps', () => {
  const forward = ['left', 'right', 'first-ephemeral', 'second-ephemeral'].map(currentPanelId =>
    stepRing({ residentPanelIds, ephemeralPanelIds, currentPanelId }, 1),
  );
  assert.deepEqual(forward, [
    { kind: 'locate', panelId: 'right' },
    { kind: 'expand', panelId: 'first-ephemeral' },
    { kind: 'expand', panelId: 'second-ephemeral' },
    { kind: 'locate', panelId: 'left' },
  ]);
  assert.deepEqual(stepRing({ residentPanelIds, ephemeralPanelIds, currentPanelId: 'left' }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
  assert.deepEqual(stepRing({ residentPanelIds, ephemeralPanelIds, currentPanelId: 'first-ephemeral' }, -1), {
    kind: 'locate',
    panelId: 'right',
  });
});

test('with nothing current the ring starts from before its first panel', () => {
  assert.deepEqual(stepRing({ residentPanelIds, ephemeralPanelIds, currentPanelId: undefined }, 1), {
    kind: 'locate',
    panelId: 'left',
  });
  assert.deepEqual(stepRing({ residentPanelIds, ephemeralPanelIds, currentPanelId: undefined }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
  assert.deepEqual(stepRing({ residentPanelIds: [], ephemeralPanelIds, currentPanelId: undefined }, -1), {
    kind: 'expand',
    panelId: 'second-ephemeral',
  });
});

test('a ring of one panel stays on it and an empty ring has no step', () => {
  assert.deepEqual(stepRing({ residentPanelIds: ['only'], ephemeralPanelIds: [], currentPanelId: 'only' }, 1), {
    kind: 'stay',
  });
  assert.deepEqual(stepRing({ residentPanelIds: [], ephemeralPanelIds: ['only'], currentPanelId: 'only' }, -1), {
    kind: 'stay',
  });
  assert.equal(stepRing({ residentPanelIds: [], ephemeralPanelIds: [], currentPanelId: undefined }, 1), undefined);
});
