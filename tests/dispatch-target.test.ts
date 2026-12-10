import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDispatchTarget } from '../app/renderer/dispatch/dispatch-target';
import { dispatchableTypes, panelTypeDefinitions } from '../app/shared/panel-types';
import { dispatchMethods } from '../app/shared/settings/workflows';

test('a new panel is unavailable only where its Agent type cannot fill into a new panel and the dispatch method is Fill only', () => {
  const shown = dispatchableTypes.flatMap(panelType =>
    dispatchMethods.map(method => ({
      panelType,
      method,
      availability: presentDispatchTarget({ kind: 'new', panelType }, method),
    })),
  );
  const unavailable = shown.filter(({ availability }) => availability.kind === 'unavailable');
  assert.deepEqual(unavailable, [
    {
      panelType: 'copilot',
      method: 'fill',
      availability: {
        kind: 'unavailable',
        reason: { id: 'fillIntoNewPanelRefused', values: { panelType: panelTypeDefinitions.copilot.name } },
      },
    },
  ]);
});

test('an existing panel is available whatever the dispatch method', () => {
  for (const method of dispatchMethods)
    assert.deepEqual(presentDispatchTarget({ kind: 'panel', panelId: 'copilot-panel' }, method), {
      kind: 'available',
    });
});
