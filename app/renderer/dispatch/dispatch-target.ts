import type { DispatchTarget } from '../../shared/dispatch';
import type { MessageReference } from '../../shared/messages';
import { canFillIntoNewPanel, panelTypeDefinitions } from '../../shared/panel-types';
import type { Delivery } from '../../shared/settings/workflows';

export type DispatchTargetAvailability = { kind: 'available' } | { kind: 'unavailable'; reason: MessageReference };

export function presentDispatchTarget(target: DispatchTarget, delivery: Delivery): DispatchTargetAvailability {
  if (target.kind === 'panel' || delivery === 'submit' || canFillIntoNewPanel(target.panelType))
    return { kind: 'available' };
  return {
    kind: 'unavailable',
    reason: { id: 'fillIntoNewPanelUnsupported', values: { panelType: panelTypeDefinitions[target.panelType].name } },
  };
}
