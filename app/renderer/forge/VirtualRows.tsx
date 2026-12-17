import { useImperativeHandle, useState, type Ref, type RefCallback } from 'react';
import { flushSync } from 'react-dom';
import { useShownForgeRowsReport } from './sidebar-reports';
import {
  sumHeightsBefore,
  findReadingPositionAt,
  locateReadingPosition,
  buildRowWindow,
  type ReadingPosition,
} from './virtual-rows';

const overscan = 4;
const unmeasuredRowHeight = 56;

function estimateRowHeight(measured: ReadonlyMap<number, number>) {
  if (!measured.size) return unmeasuredRowHeight;
  return [...measured.values()].reduce((total, height) => total + height, 0) / measured.size;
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
  failed(error: unknown): void;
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
  const [measured, setMeasured] = useState<ReadonlyMap<number, number>>(new Map());
  const expected = estimateRowHeight(measured);
  const heights = keys.map(key => measured.get(key) ?? expected);
  const { start, end, heightAbove, heightBelow } = buildRowWindow(heights, {
    ...host.view,
    overscan,
  });
  const rendered = keys.slice(start, end).map((_, offset) => start + offset);
  useShownForgeRowsReport(host.projectId, rendered.flatMap(listShownNumbers), host.failed);

  const measure =
    (key: number): RefCallback<HTMLLIElement> =>
    item => {
      if (!item) return;
      const height = item.offsetHeight;
      setMeasured(last => (last.get(key) === height ? last : new Map(last).set(key, height)));
    };
  useImperativeHandle(host.ref, () => ({
    findReadingPosition: () => findReadingPositionAt(keys, heights, host.view.scrollTop),
    restoreReadingPosition: position => host.scrollTo(locateReadingPosition(position, keys, heights)),
    revealRow(key) {
      const index = keys.indexOf(key);
      if (index < 0) return false;
      if (index < start || index >= end) flushSync(() => host.scrollTo(sumHeightsBefore(heights, index)));
      return true;
    },
  }));

  return (
    <ul {...list} style={{ paddingTop: heightAbove, paddingBottom: heightBelow }}>
      {rendered.map(index => renderRow(index, measure(keys[index])))}
    </ul>
  );
}
