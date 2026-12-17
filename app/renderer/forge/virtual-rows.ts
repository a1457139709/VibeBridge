export interface RowWindow {
  start: number;
  end: number;
  heightAbove: number;
  heightBelow: number;
}

export interface ViewOfRows {
  scrollTop: number;
  viewport: number;
  overscan: number;
}

export interface ReadingPosition {
  key: number;
  index: number;
  offset: number;
}

export const sumHeightsBefore = (heights: number[], index: number) =>
  heights.slice(0, index).reduce((total, height) => total + height, 0);

function findRowIndexAt(heights: number[], offset: number) {
  let top = 0;
  for (const [index, height] of heights.entries()) {
    if (top + height > offset) return index;
    top += height;
  }
  return heights.length - 1;
}

export function buildRowWindow(heights: number[], { scrollTop, viewport, overscan }: ViewOfRows): RowWindow {
  if (!heights.length) return { start: 0, end: 0, heightAbove: 0, heightBelow: 0 };
  const first = findRowIndexAt(heights, scrollTop);
  const last = viewport > 0 ? findRowIndexAt(heights, scrollTop + viewport - 1) : first;
  const start = Math.max(first - overscan, 0);
  const end = Math.min(last + 1 + overscan, heights.length);
  return {
    start,
    end,
    heightAbove: sumHeightsBefore(heights, start),
    heightBelow: sumHeightsBefore(heights, heights.length) - sumHeightsBefore(heights, end),
  };
}

export function findReadingPositionAt(keys: number[], heights: number[], scrollTop: number): ReadingPosition | null {
  if (!keys.length) return null;
  const index = findRowIndexAt(heights, scrollTop);
  return {
    key: keys[index],
    index,
    offset: scrollTop - sumHeightsBefore(heights, index),
  };
}

export function locateReadingPosition(position: ReadingPosition, keys: number[], heights: number[]) {
  if (!keys.length) return 0;
  const found = keys.indexOf(position.key);
  const index = found >= 0 ? found : Math.min(position.index, keys.length - 1);
  return sumHeightsBefore(heights, index) + position.offset;
}
