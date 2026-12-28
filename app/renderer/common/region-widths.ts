import { useSyncExternalStore } from 'react';

export type Region = 'navigation' | 'forgeSidebar' | 'detail';
export type RegionWidths = Record<Region, number>;
export interface RegionFit {
  width: number;
  maxWidth: number;
}
export type RegionResizeStarter = (region: Region) => number;
export const clampRegionWidth = (width: number, narrowest: number, widest: number) =>
  Math.round(Math.max(narrowest, Math.min(widest, width)));

export function fitRegions(
  windowWidth: number,
  remembered: RegionWidths,
  lastResizedRegion: Region,
): Record<Region, RegionFit> {
  const clampToRoom = (width: number, room: number) => Math.max(0, Math.min(width, room));
  const drawnWidths = { ...remembered };
  if (lastResizedRegion === 'forgeSidebar') {
    drawnWidths.forgeSidebar = clampToRoom(remembered.forgeSidebar, windowWidth);
  } else {
    drawnWidths[lastResizedRegion] = clampToRoom(remembered[lastResizedRegion], windowWidth);
    drawnWidths.forgeSidebar = clampToRoom(remembered.forgeSidebar, windowWidth - drawnWidths[lastResizedRegion]);
  }
  for (const region of ['navigation', 'detail'] as const)
    if (region !== lastResizedRegion)
      drawnWidths[region] = clampToRoom(remembered[region], windowWidth - drawnWidths.forgeSidebar);
  return {
    navigation: { width: drawnWidths.navigation, maxWidth: windowWidth - drawnWidths.forgeSidebar },
    forgeSidebar: { width: drawnWidths.forgeSidebar, maxWidth: windowWidth - drawnWidths.navigation },
    detail: { width: drawnWidths.detail, maxWidth: windowWidth - drawnWidths.forgeSidebar },
  };
}

const subscribeToWindowWidth = (changed: () => void) => {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
};
export const useWindowWidth = () => useSyncExternalStore(subscribeToWindowWidth, () => window.innerWidth);
