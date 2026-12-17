import { encodeMessage, toNestedMessage, type MessageId, type MessageReference } from './messages';
import { panelTypeDefinitions, type DispatchableType, type DispatchDeclaration } from './panel-types';
import { dispatchMethodLabels, type DispatchMethod } from './dispatch-method';
import type { DispatchPanelKind } from './dispatch';

export type DispatchAvailability = { kind: 'available' } | { kind: 'unavailable'; reason: MessageReference };

const panelKindLabels = {
  new: 'dispatchToNewPanel',
  existing: 'dispatchToExistingPanel',
} as const satisfies Record<DispatchPanelKind, MessageId>;

export function checkDispatchAvailability(
  panelType: DispatchableType,
  panelKind: DispatchPanelKind,
  method: DispatchMethod,
): DispatchAvailability {
  const declaration: DispatchDeclaration = panelTypeDefinitions[panelType].dispatch;
  if (declaration.methods[panelKind].includes(method)) return { kind: 'available' };
  return {
    kind: 'unavailable',
    reason: {
      id: 'dispatchMethodUnsupported',
      values: {
        panelType: panelTypeDefinitions[panelType].name,
        method: toNestedMessage(encodeMessage(dispatchMethodLabels[method])),
        target: toNestedMessage(encodeMessage(panelKindLabels[panelKind])),
      },
    },
  };
}
