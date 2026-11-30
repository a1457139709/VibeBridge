export type RingStep = { kind: 'stay' } | { kind: 'expand'; panelId: string } | { kind: 'locate'; panelId: string };

export function stepRing(
  ring: { residents: readonly string[]; tray: readonly string[]; current: string | undefined },
  offset: -1 | 1,
): RingStep | undefined {
  const panels = [...ring.residents, ...ring.tray];
  if (!panels.length) return undefined;
  const index = ring.current ? panels.indexOf(ring.current) : offset === 1 ? -1 : 0;
  const next = panels[(index + offset + panels.length) % panels.length];
  if (next === ring.current) return { kind: 'stay' };
  return ring.tray.includes(next) ? { kind: 'expand', panelId: next } : { kind: 'locate', panelId: next };
}
