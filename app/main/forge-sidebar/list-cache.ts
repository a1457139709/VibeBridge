import { LatestRequest } from '../../shared/latest-request';
import { isSameFilter, type ForgeResult, type ListFilter, type ListPage } from '../../shared/forge/forge';
import type { ForgeListTab, ForgeListView, ForgeLists, TabList } from '../../shared/forge-sidebar/sidebar-data';

export interface CachedLists {
  view: ForgeListView;
  lists: ForgeLists;
  pageEnds: Record<ForgeListTab, number[]>;
  inView: number[];
  request: LatestRequest;
  latestFetch: Promise<void>;
}

export type CombineMode = 'replace' | 'update' | 'append';

const nothingLoaded = { loaded: null, failed: null };

export const createEmptyLists = (view: ForgeListView): CachedLists => ({
  view,
  lists: { issues: nothingLoaded, pullRequests: nothingLoaded, loading: false },
  pageEnds: { issues: [], pullRequests: [] },
  inView: [],
  request: new LatestRequest(),
  latestFetch: Promise.resolve(),
});

export const readCurrentTimestamp = () => new Date().toISOString();

export function substituteFreshItems<Item extends { number: number }>(items: Item[], fresh: Item[]) {
  const freshByNumber = new Map(fresh.map(item => [item.number, item]));
  return items.map(item => freshByNumber.get(item.number) ?? item);
}

export function mergeFreshItems<Item extends { number: number }>(items: Item[], fresh: Item[]) {
  const updated = substituteFreshItems(items, fresh);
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

interface FetchedPages<Item> {
  filter: ListFilter;
  combine: CombineMode;
  lastPage: ForgeResult<ListPage<Item>>;
  items: Item[];
  fetchedPageEnds: number[];
}

export function combineFetchedPages<Item extends { number: number }>(
  { tabList: previous, pageEnds: previousEnds }: PagedTabList<Item>,
  { filter, combine, lastPage, items, fetchedPageEnds }: FetchedPages<Item>,
): PagedTabList<Item> {
  if (!lastPage.ok) return { tabList: { ...previous, failed: lastPage }, pageEnds: previousEnds };
  const page = lastPage.value;
  const held = previous.loaded && isSameFilter(previous.loaded.filter, filter) ? previous.loaded : null;
  if (combine === 'append' && held) {
    const numbers = new Set(held.items.map(item => item.number));
    const combined = [...held.items, ...items.filter(item => !numbers.has(item.number))];
    return {
      tabList: { failed: null, loaded: { ...page, filter, items: combined, fetchedAt: held.fetchedAt } },
      pageEnds: [...previousEnds, combined.length],
    };
  }
  if (combine === 'update' && held) {
    const cursor = previousEnds.length > 1 ? held.nextCursor : page.nextCursor;
    const updated = mergeFreshItems(held.items, items);
    return {
      tabList: {
        failed: null,
        loaded: { ...page, filter, items: updated, nextCursor: cursor, fetchedAt: held.fetchedAt },
      },
      pageEnds: previousEnds,
    };
  }
  return {
    tabList: { failed: null, loaded: { ...page, filter, items, fetchedAt: readCurrentTimestamp() } },
    pageEnds: fetchedPageEnds,
  };
}

export function countPagesThroughView(cached: CachedLists) {
  const { tab } = cached.view;
  const items: { number: number }[] = cached.lists[tab].loaded?.items ?? [];
  const inView = new Set(cached.inView);
  const last = items.findLastIndex(item => inView.has(item.number));
  const ends = cached.pageEnds[tab];
  const holding = ends.findIndex(end => end > last);
  if (holding >= 0) return holding + 1;
  const pastLoadedCount = last + 1 - (ends.at(-1) ?? 0);
  return Math.max(ends.length + Math.ceil(pastLoadedCount / (ends[0] || 1)), 1);
}

export function applyRefetchedListedItems<Item extends { number: number }>(
  tabList: TabList<Item>,
  refetchedListedItems: ForgeResult<Item[]> | null,
): TabList<Item> {
  const { loaded, failed } = tabList;
  if (!loaded) return tabList;
  if (refetchedListedItems && !refetchedListedItems.ok) return { loaded, failed: failed ?? refetchedListedItems };
  const items = refetchedListedItems ? substituteFreshItems(loaded.items, refetchedListedItems.value) : loaded.items;
  return { failed, loaded: { ...loaded, items, fetchedAt: failed ? loaded.fetchedAt : readCurrentTimestamp() } };
}
