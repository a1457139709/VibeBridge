import { useImperativeHandle, useState, type Ref, type RefCallback } from 'react';
import { flushSync } from 'react-dom';
import { useShownForgeRowsReport } from './sidebar-reports';
import {
  sumHeightsBefore,
  findReadingPositionAt,
  toScrollTop,
  buildRowWindow,
  type ReadingPosition,
} from './virtual-rows';

const overscanRowCount = 4;
const unmeasuredRowHeightPx = 56;

function estimateRowHeight(measuredHeightsByKey: ReadonlyMap<number, number>) {
  if (!measuredHeightsByKey.size) return unmeasuredRowHeightPx;
  return [...measuredHeightsByKey.values()].reduce((total, height) => total + height, 0) / measuredHeightsByKey.size;
}

export interface VirtualRowsHandle {
  findReadingPosition(): ReadingPosition | null;
  restoreReadingPosition(position: ReadingPosition): void;
  revealRow(key: number): boolean;
}

export interface ScrollAreaView {
  scrollTop: number;
  viewport: number;
}

export interface VirtualRowsHost {
  projectId: string;
  view: ScrollAreaView;
  scrollTo(scrollTop: number): void;
  ref: Ref<VirtualRowsHandle>;
  onFailure(error: unknown): void;
}

export function VirtualRows({
  host,
  keys,
  renderRow,
  listShownNumbers = index => [keys[index]],
  ...list
}: {
  host: VirtualRowsHost;
  keys: number[];
  renderRow(index: number, measure: RefCallback<HTMLLIElement>): React.ReactNode;
  listShownNumbers?(index: number): number[];
} & Omit<React.HTMLAttributes<HTMLUListElement>, 'children'>) {
  const [measuredHeightsByKey, setMeasuredHeightsByKey] = useState<ReadonlyMap<number, number>>(new Map());
  const estimatedHeight = estimateRowHeight(measuredHeightsByKey);
  const heights = keys.map(key => measuredHeightsByKey.get(key) ?? estimatedHeight);
  const { start, end, heightAbove, heightBelow } = buildRowWindow(heights, {
    ...host.view,
    overscan: overscanRowCount,
  });
  const renderedIndexes = keys.slice(start, end).map((_, offset) => start + offset);
  useShownForgeRowsReport(host.projectId, renderedIndexes.flatMap(listShownNumbers), host.onFailure);

  const measure =
    (key: number): RefCallback<HTMLLIElement> =>
    item => {
      if (!item) return;
      const height = item.offsetHeight;
      setMeasuredHeightsByKey(last => (last.get(key) === height ? last : new Map(last).set(key, height)));
    };
  useImperativeHandle(host.ref, () => ({
    findReadingPosition: () => findReadingPositionAt(keys, heights, host.view.scrollTop),
    restoreReadingPosition: position => host.scrollTo(toScrollTop(position, keys, heights)),
    revealRow(key) {
      const index = keys.indexOf(key);
      if (index < 0) return false;
      if (index < start || index >= end) flushSync(() => host.scrollTo(sumHeightsBefore(heights, index)));
      return true;
    },
  }));

  return (
    <ul {...list} style={{ paddingTop: heightAbove, paddingBottom: heightBelow }}>
      {renderedIndexes.map(index => renderRow(index, measure(keys[index])))}
    </ul>
  );
}
