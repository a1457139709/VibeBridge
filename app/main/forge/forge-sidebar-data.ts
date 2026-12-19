import { z } from 'zod';
import {
  itemNumberSchema,
  itemsPerRead,
  isSameFilter,
  type ForgeResult,
  type ListFilter,
  type ListPage,
  type ListQuery,
  type RepositoryChoices,
  type RepositoryReference,
} from '../../packages/forge/contract';
import {
  ForgeListTab,
  forgeListViewSchema,
  forgeSidebarPresenceSchema,
  isSameItem,
  hasSameState,
  type DetailResult,
  type FailedPage,
  type ForgeListItems,
  type ForgeListView,
  type ForgeLists,
  type LoadedList,
  type ForgeSidebarEvent,
  type ForgeSidebarPresence,
  type ShownDetail,
  type ShownRepositoryChoices,
  type TabList,
} from '../../shared/forge/sidebar-data';
import { DetailItemKind, detailItemSchema, type DetailItem } from '../../packages/forge/contract';
import { DetailCache } from './detail-cache';
import {
  createEmptyLists,
  combineFetchedPages,
  countPagesThroughView,
  substituteFreshItems,
  applyRefetchedListedItems,
  type CombineMode,
  type CachedLists,
} from './list-cache';
import { RowRest } from './row-rest';
import { BackgroundUpdates } from './background-updates';
import type { Forges } from '../../packages/forge/main';
import { LatestRequest, type RequestTicket } from '../../packages/kit/latest-request';

export interface SidebarProjects {
  boundRepository(projectId: string): RepositoryReference | null;
  repositoryChoices(projectId: string): Promise<ForgeResult<RepositoryChoices>>;
}

const projectsCached = 5;
type ListedItemsFetcher = () => Promise<ForgeResult<ForgeListItems[ForgeListTab][]> | null>;
const noListedItemNumbersRefetching: readonly number[] = [];

interface CachedTab<T extends ForgeListTab = ForgeListTab> {
  projectId: string;
  cached: CachedLists;
  tab: T;
}

interface ListLoad {
  filter: ListFilter;
  combine: CombineMode;
  pages?: number | undefined;
  fetchListedItemsByNumber?: ListedItemsFetcher | undefined;
}

interface OpenDetail {
  item: DetailItem;
  reading: Promise<DetailResult | null> | null;
}

const pickListedItemNumbersToRead = (loaded: LoadedList<{ number: number }> | null, numbers: number[]) => {
  const held = new Set(loaded?.items.map(row => row.number));
  return numbers.filter(number => held.has(number)).slice(0, itemsPerRead);
};
const toListTab = (item: DetailItem): ForgeListTab =>
  item.kind === DetailItemKind.issue ? ForgeListTab.issues : ForgeListTab.pullRequests;
interface TabFetches<T extends ForgeListTab> {
  fetchPage(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ForgeListItems[T]>>>;
  fetchByNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<ForgeListItems[T][]>>;
  fetchDetail(repository: RepositoryReference, number: number): Promise<DetailResult>;
}
type FetchesByTab = { [K in ForgeListTab]: TabFetches<K> };
function createFetchesByTab(forges: Forges): FetchesByTab {
  const chooseForge = (repository: RepositoryReference) => forges[repository.forge];
  return {
    issues: {
      fetchPage: (repository, query) => chooseForge(repository).fetchIssuePage(repository, query),
      fetchByNumber: (repository, numbers) => chooseForge(repository).fetchIssuesByNumber(repository, numbers),
      fetchDetail: (repository, number) => chooseForge(repository).fetchIssueDetail(repository, number),
    },
    pullRequests: {
      fetchPage: (repository, query) => chooseForge(repository).fetchPullRequestPage(repository, query),
      fetchByNumber: (repository, numbers) => chooseForge(repository).fetchPullRequestsByNumber(repository, numbers),
      fetchDetail: (repository, number) => chooseForge(repository).fetchPullRequestDetail(repository, number),
    },
  };
}
function narrowToTabFetches<T extends ForgeListTab>(fetches: FetchesByTab, tab: T): TabFetches<T> {
  const tabs: { [K in ForgeListTab]: TabFetches<K> } = fetches;
  return tabs[tab];
}
function narrowToTabList<T extends ForgeListTab>(lists: ForgeLists, tab: T): TabList<ForgeListItems[T]> {
  const tabs: { [K in ForgeListTab]: TabList<ForgeListItems[K]> } = lists;
  return tabs[tab];
}

export class ForgeSidebarData {
  private lists = new Map<string, CachedLists>();
  private openDetails = new Map<string, OpenDetail>();
  private details = new DetailCache();
  private choices = new Map<string, { request: LatestRequest; choices: ShownRepositoryChoices }>();
  private bindingGenerations = new Map<string, number>();
  private presence: ForgeSidebarPresence | null = null;
  private updates = new BackgroundUpdates(projectId => this.updateListAndOpenDetail(projectId));
  private rowRest = new RowRest();
  private fetches: FetchesByTab;
  constructor(
    forges: Forges,
    private projects: SidebarProjects,
    private emit: (event: ForgeSidebarEvent) => void,
  ) {
    this.fetches = createFetchesByTab(forges);
  }

  async reportPresence(presence: ForgeSidebarPresence) {
    const reported = forgeSidebarPresenceSchema.parse(presence);
    if (!reported.visible) this.openDetails.delete(reported.projectId);
    if (!reported.visible && this.presence && this.presence.projectId !== reported.projectId) return;
    const before = this.findWatchedProjectId();
    this.presence = reported;
    const watched = this.findWatchedProjectId();
    if (watched !== before) await this.updates.updateNowAndSchedule(watched);
  }
  async showList(projectId: string, view: ForgeListView) {
    const requested = forgeListViewSchema.parse(view);
    await this.callWithBoundRepository(projectId, async () => {
      const found = this.findListsAndMarkRecent(projectId);
      if (found && found.view.tab === requested.tab && isSameFilter(found.view.filter, requested.filter)) {
        this.storeAndEmitLists(projectId, found, found.lists);
        await found.latestFetch;
        return;
      }
      const cached = found ?? this.addListsEvictingOldest(projectId, requested);
      cached.view = requested;
      const loaded = cached.lists[requested.tab].loaded;
      const cachedFilterLoaded = !!loaded && isSameFilter(loaded.filter, requested.filter);
      await this.fetchList(
        { projectId, cached, tab: requested.tab },
        { filter: requested.filter, combine: cachedFilterLoaded ? 'update' : 'replace' },
      );
    });
  }
  async recordItemsInView(projectId: string, numbers: number[]) {
    const cached = this.lists.get(projectId);
    if (cached) cached.inView = z.array(itemNumberSchema).parse(numbers);
  }
  async fetchNextPage(projectId: string) {
    const cached = this.findListsAndMarkRecent(projectId);
    const loaded = cached?.lists[cached.view.tab].loaded;
    if (!cached || !loaded?.nextCursor) return;
    await this.fetchList({ projectId, cached, tab: cached.view.tab }, { filter: loaded.filter, combine: 'append' });
  }
  async refetchListAndOpenDetail(projectId: string) {
    const cached = this.findListsAndMarkRecent(projectId);
    await Promise.all([
      cached &&
        this.fetchList(
          { projectId, cached, tab: cached.view.tab },
          { filter: cached.view.filter, combine: 'replace', pages: countPagesThroughView(cached) },
        ),
      this.refetchOpenDetail(projectId),
    ]);
  }
  async showDetail(projectId: string, item: DetailItem | null) {
    if (item === null) {
      this.openDetails.delete(projectId);
      return;
    }
    const requested = detailItemSchema.parse(item);
    await this.callWithBoundRepository(projectId, async () => {
      const cachedDetail = this.details.findAndMarkRecent(projectId, requested);
      if (cachedDetail)
        this.emit({ kind: 'forgeDetail', projectId, detail: { item: requested, result: cachedDetail, failed: null } });
      if (cachedDetail && this.details.markOpenedIfUnopened(projectId, requested)) {
        this.openDetails.set(projectId, { item: requested, reading: null });
        return;
      }
      await this.fetchOpenDetailAndSyncRow(projectId, requested, noListedItemNumbersRefetching);
    });
  }
  async refetchChangedItem(projectId: string, item: DetailItem) {
    const changed = detailItemSchema.parse(item);
    const open = this.openDetails.get(projectId);
    const opened = !!open && isSameItem(open.item, changed);
    if (!opened) this.details.discardItem(projectId, changed);
    const cached = this.lists.get(projectId);
    const tab = toListTab(changed);
    await Promise.all([
      opened && this.openAndFetchDetail(projectId, changed),
      cached && this.refetchListedItems({ projectId, cached, tab }, [changed.number]),
    ]);
  }
  scheduleDetailPrefetch(projectId: string, item: DetailItem | null) {
    const rested = item && detailItemSchema.parse(item);
    return this.rowRest.restOn(rested && (() => this.prefetchDetail(projectId, rested)));
  }
  async showRepositoryChoices(projectId: string) {
    const reading = this.projects.repositoryChoices(projectId);
    const request = this.choices.get(projectId)?.request ?? new LatestRequest();
    const ticket = request.start();
    this.choices.set(projectId, { request, choices: null });
    this.emit({ kind: 'repositoryChoices', projectId, choices: null });
    const choices = await reading;
    if (!this.choices.get(projectId)?.request.finish(ticket)) return;
    this.choices.set(projectId, { request, choices });
    this.emit({ kind: 'repositoryChoices', projectId, choices });
  }
  discardProject(projectId: string) {
    this.bindingGenerations.set(projectId, (this.bindingGenerations.get(projectId) ?? 0) + 1);
    this.lists.delete(projectId);
    this.updates.discardProject(projectId);
    this.openDetails.delete(projectId);
    this.choices.delete(projectId);
    this.details.discardProject(projectId);
  }

  private findWatchedProjectId() {
    const presence = this.presence;
    return presence?.visible && presence.foreground ? presence.projectId : null;
  }
  private async updateListAndOpenDetail(projectId: string) {
    const cached = this.findListsAndMarkRecent(projectId);
    const updating = cached && !cached.request.pending ? cached : null;
    const listedItemNumbersRefetching = updating
      ? pickListedItemNumbersToRead(updating.lists[updating.view.tab].loaded, updating.inView)
      : [];
    await Promise.all([
      cached && (updating ? this.updateList(projectId, updating) : cached.latestFetch),
      this.refetchOpenDetailAndSyncRow(projectId, listedItemNumbersRefetching),
    ]);
  }
  private refetchOpenDetail(projectId: string) {
    const open = this.openDetails.get(projectId);
    return open && (open.reading ?? this.openAndFetchDetail(projectId, open.item));
  }
  private refetchOpenDetailAndSyncRow(projectId: string, listedItemNumbersRefetching: readonly number[]) {
    const open = this.openDetails.get(projectId);
    return open && (open.reading ?? this.fetchOpenDetailAndSyncRow(projectId, open.item, listedItemNumbersRefetching));
  }
  private async updateList(projectId: string, cached: CachedLists) {
    const cachedTab = { projectId, cached, tab: cached.view.tab };
    await this.fetchList(cachedTab, {
      filter: cached.view.filter,
      combine: 'update',
      fetchListedItemsByNumber: () => this.fetchListedItemsByNumber(cachedTab, cached.inView),
    });
  }
  private async refetchListedItems(cachedTab: CachedTab, numbers: number[]) {
    const { projectId, cached, tab } = cachedTab;
    const listedItemsRead = await this.fetchListedItemsByNumber(cachedTab, numbers);
    const { loaded } = cached.lists[tab];
    if (!listedItemsRead || !loaded) return;
    if (!listedItemsRead.ok) return this.storeFailure(cachedTab, listedItemsRead);
    const items = substituteFreshItems<ForgeListItems[ForgeListTab]>(loaded.items, listedItemsRead.value);
    this.storeAndEmitLists(projectId, cached, {
      ...cached.lists,
      [tab]: { ...cached.lists[tab], loaded: { ...loaded, items } },
    });
  }
  private fetchListedItemsByNumber({ projectId, cached, tab }: CachedTab, numbers: number[]) {
    return this.callWithBoundRepository(projectId, async repository => {
      const before = cached.lists[tab].loaded;
      const asked = pickListedItemNumbersToRead(before, numbers);
      if (!before || !asked.length) return null;
      const generation = this.bindingGenerations.get(projectId);
      const read: ForgeResult<ForgeListItems[ForgeListTab][]> = await this.fetches[tab].fetchByNumber(
        repository,
        asked,
      );
      const loaded = cached.lists[tab].loaded;
      if (this.lists.get(projectId) !== cached || this.bindingGenerations.get(projectId) !== generation) return null;
      if (!loaded || !isSameFilter(loaded.filter, before.filter)) return null;
      return read;
    });
  }
  private storeFailure({ projectId, cached, tab }: CachedTab, failed: FailedPage) {
    if (this.lists.get(projectId) !== cached || cached.lists[tab].failed) return;
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, [tab]: { ...cached.lists[tab], failed } });
  }
  private findListsAndMarkRecent(projectId: string) {
    const cached = this.lists.get(projectId);
    if (cached) {
      this.lists.delete(projectId);
      this.lists.set(projectId, cached);
    }
    return cached;
  }
  private addListsEvictingOldest(projectId: string, view: ForgeListView) {
    const cached = createEmptyLists(view);
    this.lists.set(projectId, cached);
    for (const oldest of this.lists.keys()) {
      if (this.lists.size <= projectsCached) break;
      this.lists.delete(oldest);
      this.openDetails.delete(oldest);
      this.updates.discardProject(oldest);
    }
    return cached;
  }
  private fetchList<T extends ForgeListTab>(cachedTab: CachedTab<T>, listLoad: ListLoad) {
    const { cached } = cachedTab;
    cached.latestFetch = this.fetchListIfBound(cachedTab, cached.request.start(), listLoad);
    return cached.latestFetch;
  }
  private async fetchListIfBound<T extends ForgeListTab>(
    cachedTab: CachedTab<T>,
    ticket: RequestTicket,
    listLoad: ListLoad,
  ) {
    await this.callWithBoundRepository(cachedTab.projectId, repository =>
      this.fetchListPages({ ...cachedTab, repository }, ticket, listLoad),
    );
  }
  private async fetchListPages<T extends ForgeListTab>(
    { repository, projectId, cached, tab }: CachedTab<T> & { repository: RepositoryReference },
    ticket: RequestTicket,
    { filter, combine, pages = 1, fetchListedItemsByNumber }: ListLoad,
  ) {
    let pagesLeft = pages;
    const before = narrowToTabList(cached.lists, tab);
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, loading: true });
    const items: ForgeListItems[T][] = [];
    const fetchedPageEnds: number[] = [];
    let cursor = combine === 'append' ? (before.loaded?.nextCursor ?? null) : null;
    let labels = cursor === null ? null : (before.loaded?.labels ?? null);
    const firstPage = narrowToTabFetches(this.fetches, tab).fetchPage(repository, { filter, cursor });
    const listedItemsReading = fetchListedItemsByNumber ? fetchListedItemsByNumber() : null;
    let page = await firstPage;
    for (;;) {
      if (!cached.request.isLatest(ticket) || this.lists.get(projectId) !== cached) return;
      if (!page.ok) break;
      labels ??= page.value.labels;
      items.push(...page.value.items);
      fetchedPageEnds.push(items.length);
      if (!(cursor = page.value.nextCursor) || --pagesLeft < 1) break;
      page = await narrowToTabFetches(this.fetches, tab).fetchPage(repository, { filter, cursor });
    }
    const listedItemsRead = listedItemsReading && (await listedItemsReading);
    if (!cached.request.isLatest(ticket) || this.lists.get(projectId) !== cached) return;
    cached.request.finish(ticket);
    const last = page.ok && labels ? { ...page, value: { ...page.value, labels } } : page;
    const combined = combineFetchedPages(
      { tabList: narrowToTabList(cached.lists, tab), pageEnds: cached.pageEnds[tab] },
      { filter, combine, last, items, fetchedPageEnds },
    );
    cached.pageEnds[tab] = combined.pageEnds;
    const combinedTabList = listedItemsReading
      ? applyRefetchedListedItems(combined.tabList, listedItemsRead)
      : combined.tabList;
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, [tab]: combinedTabList, loading: false });
  }
  private async prefetchDetail(projectId: string, item: DetailItem) {
    if (this.findWatchedProjectId() !== projectId || this.details.hasResultOrPrefetch(projectId, item)) return;
    const open = this.openDetails.get(projectId);
    if (open && isSameItem(open.item, item)) return;
    await this.callWithBoundRepository(projectId, repository =>
      this.details.storePrefetch(projectId, item, this.fetches[toListTab(item)].fetchDetail(repository, item.number)),
    );
  }
  private async fetchOpenDetailAndSyncRow(
    projectId: string,
    item: DetailItem,
    listedItemNumbersRefetching: readonly number[],
  ) {
    const result = await this.openAndFetchDetail(projectId, item);
    if (result?.ok && !listedItemNumbersRefetching.includes(item.number))
      await this.refetchDifferingListItem(projectId, item, result);
  }
  private openAndFetchDetail(projectId: string, item: DetailItem) {
    const open: OpenDetail = { item, reading: null };
    this.openDetails.set(projectId, open);
    open.reading = this.callWithBoundRepository(projectId, repository =>
      this.fetchOpenDetail(repository, projectId, open),
    ).finally(() => (open.reading = null));
    return open.reading;
  }
  private async fetchOpenDetail(repository: RepositoryReference, projectId: string, open: OpenDetail) {
    const { item } = open;
    const generation = this.bindingGenerations.get(projectId);
    const result = await (this.details.takePrefetch(projectId, item) ??
      this.fetches[toListTab(item)].fetchDetail(repository, item.number));
    if (result.ok && this.bindingGenerations.get(projectId) === generation)
      this.details.storeEvictingOldest(projectId, item, result);
    if (this.openDetails.get(projectId) !== open) return null;
    const cachedDetail = result.ok ? undefined : this.details.findAndMarkRecent(projectId, item);
    const detail: ShownDetail =
      cachedDetail && !result.ok
        ? { item, result: cachedDetail, failed: result.error }
        : { item, result, failed: null };
    this.emit({ kind: 'forgeDetail', projectId, detail });
    return result;
  }
  private async refetchDifferingListItem(
    projectId: string,
    item: DetailItem,
    result: Extract<DetailResult, { ok: true }>,
  ) {
    const cached = this.lists.get(projectId);
    const tab = toListTab(item);
    if (!cached || cached.view.tab !== tab) return;
    const row = narrowToTabList(cached.lists, tab).loaded?.items.find(listed => listed.number === item.number);
    if (!row || hasSameState(row, result.value)) return;
    await this.refetchListedItems({ projectId, cached, tab }, [item.number]);
  }

  private async callWithBoundRepository<T>(projectId: string, read: (repository: RepositoryReference) => Promise<T>) {
    const repository = this.projects.boundRepository(projectId);
    return repository ? read(repository) : null;
  }
  private storeAndEmitLists(projectId: string, cached: CachedLists, lists: ForgeLists) {
    cached.lists = lists;
    this.emit({ kind: 'forgeLists', projectId, lists });
  }
}
