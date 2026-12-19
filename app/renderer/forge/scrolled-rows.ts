import { useCallback, useRef, useState } from 'react';
import { ForgeListTab } from '../../shared/forge/sidebar-data';
import { type DetailItem, DetailItemKind } from '../../packages/forge/contract';
import { useResizeObserver } from '../../packages/ui/resize-observer';
import { findRowTitleOf } from './ForgeRows';
import type { ScrollAreaView, VirtualRowsHandle, VirtualRowsHost } from './VirtualRows';
import type { ReadingPosition } from './virtual-rows';

const readScrollAreaView = (scrollArea: HTMLElement): ScrollAreaView => ({
  scrollTop: scrollArea.scrollTop,
  viewport: scrollArea.clientHeight,
});
const isSameView = (a: ScrollAreaView, b: ScrollAreaView) => a.scrollTop === b.scrollTop && a.viewport === b.viewport;

export function useScrolledRows(projectId: string, failed: (error: unknown) => void) {
  const [scrollArea, setScrollArea] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<ScrollAreaView>({
    scrollTop: 0,
    viewport: 0,
  });
  const updateView = (element: HTMLElement) => {
    const read = readScrollAreaView(element);
    setView(last => (isSameView(last, read) ? last : read));
  };
  const attachScrollArea = useCallback((element: HTMLDivElement | null) => {
    setScrollArea(element);
    if (!element) return;
    const read = readScrollAreaView(element);
    setView(last => (isSameView(last, read) ? last : read));
  }, []);
  useResizeObserver(scrollArea, () => {
    if (scrollArea) updateView(scrollArea);
  });
  const virtualRows = useRef<VirtualRowsHandle>(null);
  const readingPosition = useRef<ReadingPosition | null>(null);
  const rowsHost: VirtualRowsHost = {
    projectId,
    view,
    ref: virtualRows,
    failed,
    scrollTo(scrollTop) {
      if (!scrollArea) return;
      scrollArea.scrollTo({ top: scrollTop });
      updateView(scrollArea);
    },
  };
  return {
    scrollArea,
    attachScrollArea,
    updateScrollAreaView() {
      if (scrollArea) updateView(scrollArea);
    },
    rowsHost,
    saveReadingPosition() {
      readingPosition.current = virtualRows.current?.findReadingPosition() ?? null;
    },
    restoreReadingPosition() {
      if (!readingPosition.current) return;
      virtualRows.current?.restoreReadingPosition(readingPosition.current);
      readingPosition.current = null;
    },
    findOrRevealRowTitle(item: DetailItem, tab: ForgeListTab) {
      const title = findRowTitleOf(scrollArea, item);
      if (title || (item.kind === DetailItemKind.issue) !== (tab === ForgeListTab.issues)) return title;
      return virtualRows.current?.revealRow(item.number) ? findRowTitleOf(scrollArea, item) : undefined;
    },
  };
}
