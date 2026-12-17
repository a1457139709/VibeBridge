import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseFullAreaDeparture } from '../app/renderer/panels/panel-location';

const resident = { projectId: 'p', panelId: 'resident', ephemeral: false };
const ephemeral = { projectId: 'p', panelId: 'ephemeral', ephemeral: true };

test('locating a resident panel of the same project sends the expanded tray panel back into its card', () => {
  assert.equal(chooseFullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, resident), 'intoCard');
});

test('locating another tray panel, another project, or leaving a maximized panel fades the full-area panel out', () => {
  assert.equal(chooseFullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, ephemeral), 'fade');
  assert.equal(
    chooseFullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, { ...resident, projectId: 'other' }),
    'fade',
  );
  assert.equal(chooseFullAreaDeparture({ projectId: 'p', view: { maximized: 'shown' } }, resident), 'fade');
});

test('the full-area panel stays when nothing fills the area, the target is that panel, or no panel is named', () => {
  assert.equal(chooseFullAreaDeparture({ projectId: 'p', view: {} }, resident), 'stay');
  assert.equal(chooseFullAreaDeparture({ projectId: 'p', view: { expanded: 'ephemeral' } }, ephemeral), 'stay');
  assert.equal(
    chooseFullAreaDeparture({ projectId: 'p', view: { expanded: 'shown' } }, { ...resident, panelId: undefined }),
    'stay',
  );
});
