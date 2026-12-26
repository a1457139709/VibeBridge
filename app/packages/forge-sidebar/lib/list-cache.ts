import { LatestRequest } from '../../../shared/latest-request';
import { isSameFilter, type ForgeResult, type ListFilter, type ListPage } from '../../../shared/forge/forge';
import type { ForgeListTab, ForgeListView, ForgeLists, TabList } from '../../../shared/forge-sidebar/sidebar-data';

export interface CachedLists {
  view: ForgeListView;
  lists: ForgeLists;
  pageEnds: Record<ForgeListTab, number[]>;
  inView: number[];
  request: LatestRequest;
  latestFetch: Promise<void>;
}

export type CombineMode = 'replace' | 'update' | 'append';

const nothingLoaded = { loadedList: null, failedPage: null };

export const createEmptyLists = (view: ForgeListView): CachedLists => ({
  view,
  lists: { issues: nothingLoaded, pullRequests: nothingLoaded, loading: false },
  pageEnds: { issues: [], pullRequests: [] },
  inView: [],
  request: new LatestRequest(),
  latestFetch: Promise.resolve(),
});

export function substituteFreshItems<Item extends { number: number }>(items: Item[], fresh: Item[]) {
  const freshByNumber = new Map(fresh.map(item => [item.number, item]));
  return items.map(item => freshByNumber.get(item.number) ?? item);
}

function mergeFreshItems<Item extends { number: number }>(items: Item[], fresh: Item[]) {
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
  if (!lastPage.ok) return { tabList: { ...previous, failedPage: lastPage }, pageEnds: previousEnds };
  const page = lastPage.value;
  const held = previous.loadedList && isSameFilter(previous.loadedList.filter, filter) ? previous.loadedList : null;
  if (combine === 'append' && held) {
    const numbers = new Set(held.items.map(item => item.number));
    const combined = [...held.items, ...items.filter(item => !numbers.has(item.number))];
    return {
      tabList: { failedPage: null, loadedList: { ...page, filter, items: combined, fetchedAt: held.fetchedAt } },
      pageEnds: [...previousEnds, combined.length],
    };
  }
  if (combine === 'update' && held) {
    const cursor = previousEnds.length > 1 ? held.nextCursor : page.nextCursor;
    const updated = mergeFreshItems(held.items, items);
    return {
      tabList: {
        failedPage: null,
        loadedList: { ...page, filter, items: updated, nextCursor: cursor, fetchedAt: held.fetchedAt },
      },
      pageEnds: previousEnds,
    };
  }
  return {
    tabList: { failedPage: null, loadedList: { ...page, filter, items, fetchedAt: new Date().toISOString() } },
    pageEnds: fetchedPageEnds,
  };
}

export function countPagesThroughView(cached: CachedLists) {
  const { tab } = cached.view;
  const items: { number: number }[] = cached.lists[tab].loadedList?.items ?? [];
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
  const { loadedList, failedPage } = tabList;
  if (!loadedList) return tabList;
  if (refetchedListedItems && !refetchedListedItems.ok)
    return { loadedList, failedPage: failedPage ?? refetchedListedItems };
  const items = refetchedListedItems
    ? substituteFreshItems(loadedList.items, refetchedListedItems.value)
    : loadedList.items;
  return {
    failedPage,
    loadedList: { ...loadedList, items, fetchedAt: failedPage ? loadedList.fetchedAt : new Date().toISOString() },
  };
}
