import { message, nestedMessage, type MessageId, type MessageReference } from './messages';
import { panelTypeDefinitions, type DispatchableType, type DispatchDeclaration } from './panel-types';
import { dispatchMethodLabels, type DispatchMethod } from './dispatch-method';
import type { DispatchTargetKind } from './dispatch-target-kind';

export type DispatchAvailability = { kind: 'available' } | { kind: 'unavailable'; reason: MessageReference };

const targetKindLabels = {
  new: 'dispatchToNewPanel',
  panel: 'dispatchToExistingPanel',
} as const satisfies Record<DispatchTargetKind, MessageId>;

export function dispatchAvailability(
  panelType: DispatchableType,
  targetKind: DispatchTargetKind,
  method: DispatchMethod,
): DispatchAvailability {
  const declaration: DispatchDeclaration = panelTypeDefinitions[panelType].dispatch;
  if (declaration.methods[targetKind].includes(method)) return { kind: 'available' };
  return {
    kind: 'unavailable',
    reason: {
      id: 'dispatchMethodUnsupported',
      values: {
        panelType: panelTypeDefinitions[panelType].name,
        method: nestedMessage(message(dispatchMethodLabels[method])),
        target: nestedMessage(message(targetKindLabels[targetKind])),
      },
    },
  };
}
