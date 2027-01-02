import { useRef, useState, type PointerEvent } from 'react';
import type { DesktopAPI } from '#shared/api';
import type { Snapshot } from '#shared/snapshot';
import { sidebars, type Sidebar, type SidebarPreferences } from '#packages/sidebars/domain';
import { toErrorMessage } from '#shared/caught-error';
import { capturePointer } from './pointer-capture';
import { requireValue } from './required';
import { LatestRequest, type RequestTicket } from '#shared/latest-request';
import { clampRegionWidth, type RegionResizeStarter } from './region-widths';

interface Options {
  sidebar: Sidebar;
  snapshot: Snapshot | undefined;
  api: Pick<DesktopAPI, 'saveSidebar'>;
  resizeDirection: 1 | -1;
  startRegionResize: RegionResizeStarter;
  report(message: string): void;
}

export function useSidebarPreferences({ sidebar, snapshot, api, resizeDirection, startRegionResize, report }: Options) {
  const { defaults, minWidth } = sidebars[sidebar];
  const [stored, setStored] = useState<{ preferences: SidebarPreferences; snapshot?: Snapshot }>({
    preferences: defaults,
  });
  if (snapshot && snapshot !== stored.snapshot) setStored({ preferences: snapshot[sidebar], snapshot });
  const [unsaved, setUnsaved] = useState<SidebarPreferences>();
  const preferences = unsaved ?? stored.preferences;
  const [latestOperation] = useState(() => new LatestRequest());
  const cancelResize = useRef<(() => void) | undefined>(undefined);

  function replaceOperation() {
    const operation = latestOperation.start();
    cancelResize.current?.();
    return operation;
  }
  function finishOperation(operation: RequestTicket) {
    if (!latestOperation.finish(operation)) return false;
    setUnsaved(undefined);
    return true;
  }
  function savePreferences(operation: RequestTicket, next: SidebarPreferences) {
    void api
      .saveSidebar(sidebar, next)
      .then(() => {
        if (finishOperation(operation)) setStored(previous => ({ ...previous, preferences: next }));
      })
      .catch(error => {
        if (finishOperation(operation)) report(toErrorMessage(error));
      });
  }
  function toggleVisibility() {
    if (!snapshot) return preferences.visible;
    const next = { ...stored.preferences, visible: !preferences.visible };
    const operation = replaceOperation();
    setUnsaved(next);
    savePreferences(operation, next);
    return next.visible;
  }
  function startResize(event: PointerEvent<HTMLElement>) {
    if (!snapshot || event.button !== 0) return;
    event.preventDefault();
    const widest = startRegionResize(sidebar);
    const clampWidth = (width: number) => clampRegionWidth(width, minWidth, widest);
    const operation = replaceOperation();
    const base = stored.preferences;
    const element = event.currentTarget,
      start = event.clientX;
    const width = requireValue(element.parentElement, 'the sidebar').getBoundingClientRect().width;
    let next = clampWidth(width);
    const onMove = (pointer: globalThis.PointerEvent) => {
      next = clampWidth(width + resizeDirection * (pointer.clientX - start));
      setUnsaved({ ...base, width: next });
    };
    const onFinish = (commit: boolean) => {
      window.removeEventListener('blur', cancel);
      cancelResize.current = undefined;
      if (!latestOperation.isLatest(operation)) return;
      if (commit) savePreferences(operation, { ...base, width: next });
      else finishOperation(operation);
    };
    const cancel = capturePointer(element, event.pointerId, { onMove, onFinish });
    cancelResize.current = cancel;
    window.addEventListener('blur', cancel);
  }
  return { preferences, toggleVisibility, startResize };
}
