import type { Box } from '../../packages/layout/contract';

export type ResidentSlot = 'shown' | 'covered' | 'revealed';

export function chooseResidentSlot(
  panelId: string,
  box: Box,
  view: { maximized: string | undefined; ephemeralPanelExpanded: boolean },
): ResidentSlot {
  if (!view.ephemeralPanelExpanded) return 'shown';
  const onTopRow = view.maximized ? view.maximized === panelId : box.y === 0;
  return onTopRow ? 'revealed' : 'covered';
}
