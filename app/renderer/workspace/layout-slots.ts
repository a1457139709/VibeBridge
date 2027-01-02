import type { Box } from '#packages/panels/layout';

export type ResidentSlot = 'shown' | 'covered' | 'revealed';

export function chooseResidentSlot(
  panelId: string,
  box: Box,
  view: { maximizedPanelId: string | undefined; ephemeralPanelExpanded: boolean },
): ResidentSlot {
  if (!view.ephemeralPanelExpanded) return 'shown';
  const onTopRow = view.maximizedPanelId ? view.maximizedPanelId === panelId : box.y === 0;
  return onTopRow ? 'revealed' : 'covered';
}
