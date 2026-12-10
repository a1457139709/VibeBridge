import type { MessageReference } from './messages';
import {
  panelTypeDefinitions,
  type DispatchableType,
  type DispatchDeclaration,
  type DispatchTargetKind,
} from './panel-types';
import type { DispatchMethod } from './settings/workflows';

export type DispatchAvailability = { kind: 'available' } | { kind: 'unavailable'; reason: MessageReference };

export function dispatchAvailability(
  panelType: DispatchableType,
  targetKind: DispatchTargetKind,
  method: DispatchMethod,
): DispatchAvailability {
  const declaration: DispatchDeclaration = panelTypeDefinitions[panelType].dispatch;
  if (declaration.methods[targetKind].includes(method)) return { kind: 'available' };
  return {
    kind: 'unavailable',
    reason: { id: 'fillIntoNewPanelRefused', values: { panelType: panelTypeDefinitions[panelType].name } },
  };
}
