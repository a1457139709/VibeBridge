import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDispatchAvailability } from '../app/shared/dispatch-availability';
import { dispatchableTypes, panelTypeDefinitions, type DispatchDeclaration } from '../app/shared/panel-types';
import { dispatchMethodLabels, dispatchMethodSchema, type DispatchMethod } from '../app/shared/dispatch-method';
import { dispatchPanelSchema, type DispatchPanelKind } from '../app/shared/dispatch';
import { encodeMessage, toNestedMessage } from '../app/shared/messages';

const combinations = (methodsOf: (declared: readonly DispatchMethod[]) => readonly DispatchMethod[]) =>
  dispatchableTypes.flatMap(panelType =>
    dispatchPanelSchema.options.flatMap(
      ({
        shape: {
          kind: { value: panelKind },
        },
      }) => {
        const declared: Record<DispatchPanelKind, readonly DispatchMethod[]> =
          panelTypeDefinitions[panelType].dispatch.methods;
        return methodsOf(declared[panelKind]).map(method => ({ panelType, panelKind, method }));
      },
    ),
  );

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const methodsDeclarePanelKinds: Same<keyof DispatchDeclaration['methods'], DispatchPanelKind> = true;

test('a dispatch declaration lists methods for exactly the dispatch panel kinds', () => {
  assert.equal(methodsDeclarePanelKinds, true);
});

const panelKindMessages = { new: 'dispatchToNewPanel', existing: 'dispatchToExistingPanel' } as const;

test('every dispatch method a dispatchable type declares for a target kind is available', () => {
  const declared = combinations(methods => methods);
  assert.ok(declared.length > 0);
  for (const { panelType, panelKind, method } of declared)
    assert.deepEqual(checkDispatchAvailability(panelType, panelKind, method), { kind: 'available' });
});

test('every dispatch method a dispatchable type leaves undeclared for a target kind is unavailable with the refusal naming its type, the method and the target kind', () => {
  const undeclared = combinations(methods => dispatchMethodSchema.options.filter(method => !methods.includes(method)));
  assert.ok(undeclared.length > 0);
  for (const { panelType, panelKind, method } of undeclared)
    assert.deepEqual(checkDispatchAvailability(panelType, panelKind, method), {
      kind: 'unavailable',
      reason: {
        id: 'dispatchMethodUnsupported',
        values: {
          panelType: panelTypeDefinitions[panelType].name,
          method: toNestedMessage(encodeMessage(dispatchMethodLabels[method])),
          target: toNestedMessage(encodeMessage(panelKindMessages[panelKind])),
        },
      },
    });
});
