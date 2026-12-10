import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDispatchTarget } from '../app/renderer/dispatch/dispatch-target';
import { dispatchableTypes, panelTypeDefinitions } from '../app/shared/panel-types';
import { deliveries } from '../app/shared/settings/workflows';

test('a new panel is unavailable only where its Agent type cannot fill into a new panel and the delivery is Fill only', () => {
  const shown = dispatchableTypes.flatMap(panelType =>
    deliveries.map(delivery => ({
      panelType,
      delivery,
      availability: presentDispatchTarget({ kind: 'new', panelType }, delivery),
    })),
  );
  const unavailable = shown.filter(({ availability }) => availability.kind === 'unavailable');
  assert.deepEqual(unavailable, [
    {
      panelType: 'copilot',
      delivery: 'fill',
      availability: {
        kind: 'unavailable',
        reason: { id: 'fillIntoNewPanelUnsupported', values: { panelType: panelTypeDefinitions.copilot.name } },
      },
    },
  ]);
});

test('an existing panel is available whatever the delivery', () => {
  for (const delivery of deliveries)
    assert.deepEqual(presentDispatchTarget({ kind: 'panel', panelId: 'copilot-panel' }, delivery), {
      kind: 'available',
    });
});
