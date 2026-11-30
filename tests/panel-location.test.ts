import test from 'node:test';
import assert from 'node:assert/strict';
import { fullAreaDeparture } from '../app/renderer/panels/panel-location';

const resident = { projectId: 'p', panelId: 'resident', ephemeral: false };
const ephemeral = { projectId: 'p', panelId: 'ephemeral', ephemeral: true };

test('locating a resident panel of the same project sends the expanded tray panel back into its card', () => {
  assert.equal(fullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, resident), 'intoCard');
});

test('locating another tray panel or another project fades the full-area panel out', () => {
  assert.equal(fullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, ephemeral), 'fade');
  assert.equal(
    fullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, { ...resident, projectId: 'other' }),
    'fade',
  );
  assert.equal(fullAreaDeparture({ projectId: 'p', view: { maximized: 'shown' } }, resident), 'fade');
});

test('the full-area panel stays when nothing fills the area, the target is that panel, or no panel is named', () => {
  assert.equal(fullAreaDeparture({ projectId: 'p', view: {} }, resident), 'stay');
  assert.equal(fullAreaDeparture({ projectId: 'p', view: { expanded: 'ephemeral' } }, ephemeral), 'stay');
  assert.equal(
    fullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, { ...resident, panelId: undefined }),
    'stay',
  );
  assert.equal(fullAreaDeparture({ projectId: undefined, view: {} }, resident), 'stay');
});
