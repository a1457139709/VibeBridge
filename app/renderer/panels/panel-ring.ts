export type RingStep = { kind: 'stay' } | { kind: 'expand'; panelId: string } | { kind: 'locate'; panelId: string };

export function stepRing(
  ring: {
    residentPanelIds: readonly string[];
    ephemeralPanelIds: readonly string[];
    currentPanelId: string | undefined;
  },
  offset: -1 | 1,
): RingStep | undefined {
  const panelIds = [...ring.residentPanelIds, ...ring.ephemeralPanelIds];
  if (!panelIds.length) return undefined;
  let index = offset === 1 ? -1 : 0;
  if (ring.currentPanelId) index = panelIds.indexOf(ring.currentPanelId);
  const nextPanelId = panelIds[(index + offset + panelIds.length) % panelIds.length];
  if (nextPanelId === ring.currentPanelId) return { kind: 'stay' };
  return ring.ephemeralPanelIds.includes(nextPanelId)
    ? { kind: 'expand', panelId: nextPanelId }
    : { kind: 'locate', panelId: nextPanelId };
}
