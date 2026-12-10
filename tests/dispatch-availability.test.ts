import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchAvailability } from '../app/shared/dispatch-availability';
import { dispatchableTypes, panelTypeDefinitions } from '../app/shared/panel-types';
import { dispatchMethodLabels, dispatchMethods, type DispatchMethod } from '../app/shared/dispatch-method';
import { dispatchTargetKinds, type DispatchTargetKind } from '../app/shared/dispatch-target-kind';
import { message, nestedMessage } from '../app/shared/messages';

const combinations = (methodsOf: (declared: readonly DispatchMethod[]) => readonly DispatchMethod[]) =>
  dispatchableTypes.flatMap(panelType =>
    dispatchTargetKinds.flatMap(targetKind => {
      const declared: Record<DispatchTargetKind, readonly DispatchMethod[]> =
        panelTypeDefinitions[panelType].dispatch.methods;
      return methodsOf(declared[targetKind]).map(method => ({ panelType, targetKind, method }));
    }),
  );

const targetKindMessages = { new: 'dispatchToNewPanel', panel: 'dispatchToExistingPanel' } as const;

test('every dispatch method a dispatchable type declares for a target kind is available', () => {
  const declared = combinations(methods => methods);
  assert.ok(declared.length > 0);
  for (const { panelType, targetKind, method } of declared)
    assert.deepEqual(dispatchAvailability(panelType, targetKind, method), { kind: 'available' });
});

test('every dispatch method a dispatchable type leaves undeclared for a target kind is unavailable with the refusal naming its type, the method and the target kind', () => {
  const undeclared = combinations(methods => dispatchMethods.filter(method => !methods.includes(method)));
  assert.ok(undeclared.length > 0);
  for (const { panelType, targetKind, method } of undeclared)
    assert.deepEqual(dispatchAvailability(panelType, targetKind, method), {
      kind: 'unavailable',
      reason: {
        id: 'dispatchMethodUnsupported',
        values: {
          panelType: panelTypeDefinitions[panelType].name,
          method: nestedMessage(message(dispatchMethodLabels[method])),
          target: nestedMessage(message(targetKindMessages[targetKind])),
        },
      },
    });
});
