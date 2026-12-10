import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchAvailability } from '../app/shared/dispatch-availability';
import { dispatchableTypes, panelTypeDefinitions, type DispatchTargetKind } from '../app/shared/panel-types';
import { dispatchMethods, type DispatchMethod } from '../app/shared/settings/workflows';

const targetKinds: DispatchTargetKind[] = ['new', 'panel'];

const combinations = (methodsOf: (declared: readonly DispatchMethod[]) => readonly DispatchMethod[]) =>
  dispatchableTypes.flatMap(panelType =>
    targetKinds.flatMap(targetKind => {
      const declared: Record<DispatchTargetKind, readonly DispatchMethod[]> =
        panelTypeDefinitions[panelType].dispatch.methods;
      return methodsOf(declared[targetKind]).map(method => ({ panelType, targetKind, method }));
    }),
  );

test('every dispatch method a dispatchable type declares for a target kind is available', () => {
  const declared = combinations(methods => methods);
  assert.ok(declared.length > 0);
  for (const { panelType, targetKind, method } of declared)
    assert.deepEqual(dispatchAvailability(panelType, targetKind, method), { kind: 'available' });
});

test('every dispatch method a dispatchable type leaves undeclared for a target kind is unavailable with the refusal naming its type', () => {
  const undeclared = combinations(methods => dispatchMethods.filter(method => !methods.includes(method)));
  for (const { panelType, targetKind, method } of undeclared)
    assert.deepEqual(dispatchAvailability(panelType, targetKind, method), {
      kind: 'unavailable',
      reason: { id: 'fillIntoNewPanelRefused', values: { panelType: panelTypeDefinitions[panelType].name } },
    });
});
