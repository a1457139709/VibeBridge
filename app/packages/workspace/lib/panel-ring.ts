export type RingStep = { kind: 'stay' } | { kind: 'expand'; panelId: string } | { kind: 'locate'; panelId: string };

export function stepRing(
  ring: { residentPanelIds: readonly string[]; ephemeralPanelIds: readonly string[]; current: string | undefined },
  offset: -1 | 1,
): RingStep | undefined {
  const panels = [...ring.residentPanelIds, ...ring.ephemeralPanelIds];
  if (!panels.length) return undefined;
  let index = offset === 1 ? -1 : 0;
  if (ring.current) index = panels.indexOf(ring.current);
  const next = panels[(index + offset + panels.length) % panels.length];
  if (next === ring.current) return { kind: 'stay' };
  return ring.ephemeralPanelIds.includes(next) ? { kind: 'expand', panelId: next } : { kind: 'locate', panelId: next };
}
