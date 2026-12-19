import { useEffect, useEffectEvent, useRef } from 'react';
import { isSameItem } from '../../shared/forge/sidebar-data';
import { type DetailItem } from '../../packages/forge/contract';
import { useChildListObserver } from '../common/child-list-observer';
import { findListRowOf } from './ForgeRows';

interface RestingRow {
  row: Element;
  item: DetailItem;
}

export function useRestingRowReport(scrollArea: HTMLElement | null, report: (item: DetailItem | null) => void) {
  const resting = useRef<RestingRow | null>(null);
  const restOn = useEffectEvent((found: RestingRow | null) => {
    const changed = !isSameItem(resting.current?.item ?? null, found?.item ?? null);
    resting.current = found;
    if (changed) report(found?.item ?? null);
  });
  useEffect(() => {
    if (!scrollArea) return;
    const findListRowAt = (target: EventTarget | null) =>
      target instanceof Element && scrollArea.contains(target) ? findListRowOf(target) : null;
    const pointerOver = (event: PointerEvent) => restOn(findListRowAt(event.target));
    const pointerLeave = () => restOn(null);
    const focusIn = (event: FocusEvent) => restOn(findListRowAt(event.target));
    const focusOut = (event: FocusEvent) => restOn(findListRowAt(event.relatedTarget));
    scrollArea.addEventListener('pointerover', pointerOver);
    scrollArea.addEventListener('pointerleave', pointerLeave);
    scrollArea.addEventListener('focusin', focusIn);
    scrollArea.addEventListener('focusout', focusOut);
    return () => {
      scrollArea.removeEventListener('pointerover', pointerOver);
      scrollArea.removeEventListener('pointerleave', pointerLeave);
      scrollArea.removeEventListener('focusin', focusIn);
      scrollArea.removeEventListener('focusout', focusOut);
      restOn(null);
    };
  }, [scrollArea]);
  useChildListObserver(scrollArea, () => {
    if (resting.current && !resting.current.row.isConnected) {
      resting.current = null;
      report(null);
    }
  });
}
