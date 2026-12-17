import { LatestRequest } from '../../shared/latest-request';
import { sameFilter, type ForgeResult, type ListFilter, type ListPage } from '../../shared/forge/forge';
import type { ForgeListTab, ForgeListView, ForgeLists, TabList } from '../../shared/forge/sidebar-data';

export interface CachedLists {
  view: ForgeListView;
  lists: ForgeLists;
  pageEnds: Record<ForgeListTab, number[]>;
  inView: number[];
  request: LatestRequest;
  settled: Promise<void>;
}

export type Joining = 'replace' | 'update' | 'append';

const nothingLoaded = { loaded: null, failed: null };

export const emptyLists = (view: ForgeListView): CachedLists => ({
  view,
  lists: { issues: nothingLoaded, pullRequests: nothingLoaded, loading: false },
  pageEnds: { issues: [], pullRequests: [] },
  inView: [],
  request: new LatestRequest(),
  settled: Promise.resolve(),
});

export const fetchedNow = () => new Date().toISOString();

export function replacedInPlace<Item extends { number: number }>(items: Item[], fresh: Item[]) {
  const answered = new Map(fresh.map(item => [item.number, item]));
  return items.map(item => answered.get(item.number) ?? item);
}

export function updatedInPlace<Item extends { number: number }>(items: Item[], fresh: Item[]) {
  const updated = replacedInPlace(items, fresh);
  const held = new Set(items.map(item => item.number));
  let at = 0;
  for (const item of fresh) {
    if (held.has(item.number)) at = updated.findIndex(existing => existing.number === item.number) + 1;
    else updated.splice(at++, 0, item);
  }
  return updated;
}

interface PagedTabList<Item> {
  tabList: TabList<Item>;
  pageEnds: number[];
}

interface PagesToJoin<Item> {
  filter: ListFilter;
  joining: Joining;
  last: ForgeResult<ListPage<Item>>;
  items: Item[];
  fetchedPageEnds: number[];
}

export function joinedPages<Item extends { number: number }>(
  { tabList: previous, pageEnds: previousEnds }: PagedTabList<Item>,
  { filter, joining, last, items, fetchedPageEnds }: PagesToJoin<Item>,
): PagedTabList<Item> {
  if (!last.ok) return { tabList: { ...previous, failed: last }, pageEnds: previousEnds };
  const page = last.value;
  const held = previous.loaded && sameFilter(previous.loaded.filter, filter) ? previous.loaded : null;
  if (joining === 'append' && held) {
    const numbers = new Set(held.items.map(item => item.number));
    const joined = [...held.items, ...items.filter(item => !numbers.has(item.number))];
    return {
      tabList: { failed: null, loaded: { ...page, filter, items: joined, fetchedAt: held.fetchedAt } },
      pageEnds: [...previousEnds, joined.length],
    };
  }
  if (joining === 'update' && held) {
    const cursor = previousEnds.length > 1 ? held.nextCursor : page.nextCursor;
    const updated = updatedInPlace(held.items, items);
    return {
      tabList: {
        failed: null,
        loaded: { ...page, filter, items: updated, nextCursor: cursor, fetchedAt: held.fetchedAt },
      },
      pageEnds: previousEnds,
    };
  }
  return {
    tabList: { failed: null, loaded: { ...page, filter, items, fetchedAt: fetchedNow() } },
    pageEnds: fetchedPageEnds,
  };
}

export function pagesThroughView(cached: CachedLists) {
  const { tab } = cached.view;
  const items: { number: number }[] = cached.lists[tab].loaded?.items ?? [];
  const inView = new Set(cached.inView);
  const last = items.findLastIndex(item => inView.has(item.number));
  const ends = cached.pageEnds[tab];
  const holding = ends.findIndex(end => end > last);
  if (holding >= 0) return holding + 1;
  const pastLoaded = last + 1 - (ends.at(-1) ?? 0);
  return Math.max(ends.length + Math.ceil(pastLoaded / (ends[0] || 1)), 1);
}

export function updatedWithListedItems<Item extends { number: number }>(
  tabList: TabList<Item>,
  listedItemsRead: ForgeResult<Item[]> | null,
): TabList<Item> {
  const { loaded, failed } = tabList;
  if (!loaded) return tabList;
  if (listedItemsRead && !listedItemsRead.ok) return { loaded, failed: failed ?? listedItemsRead };
  const items = listedItemsRead ? replacedInPlace(loaded.items, listedItemsRead.value) : loaded.items;
  return { failed, loaded: { ...loaded, items, fetchedAt: failed ? loaded.fetchedAt : fetchedNow() } };
}
