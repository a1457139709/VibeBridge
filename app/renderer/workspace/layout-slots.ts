import type { Box } from '../../shared/layout';

export type ResidentSlot = 'shown' | 'covered' | 'revealed';

export function residentSlot(
  panelId: string,
  box: Box,
  view: { maximized: string | undefined; trayPanelExpanded: boolean },
): ResidentSlot {
  if (!view.trayPanelExpanded) return 'shown';
  const onTopRow = view.maximized ? view.maximized === panelId : box.y === 0;
  return onTopRow ? 'revealed' : 'covered';
}
