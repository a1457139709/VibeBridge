import type { DispatchTarget } from '../../shared/dispatch';
import type { MessageReference } from '../../shared/messages';
import { canFillIntoNewPanel, fillIntoNewPanelRefusal } from '../../shared/panel-types';
import type { DispatchMethod } from '../../shared/settings/workflows';

export type DispatchTargetAvailability = { kind: 'available' } | { kind: 'unavailable'; reason: MessageReference };

export function presentDispatchTarget(target: DispatchTarget, method: DispatchMethod): DispatchTargetAvailability {
  if (target.kind === 'panel' || method === 'submit' || canFillIntoNewPanel(target.panelType))
    return { kind: 'available' };
  return { kind: 'unavailable', reason: fillIntoNewPanelRefusal(target.panelType) };
}
