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
} from '../../../shared/forge/forge';
import {
  DetailItemKind,
  ForgeListTab,
  detailItemSchema,
  forgeListViewSchema,
  forgeSidebarPresenceSchema,
  isSameItem,
  hasSameState,
  type DetailItem,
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
} from '../../../shared/forge-sidebar/sidebar-data';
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
import type { Forges } from '../../forge';
import { LatestRequest, type RequestTicket } from '../../../shared/latest-request';

interface SidebarProjects {
  findBoundRepository(projectId: string): RepositoryReference | null;
  fetchRepositoryChoices(projectId: string): Promise<ForgeResult<RepositoryChoices>>;
}

const cachedProjectCount = 5;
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
  pageCount?: number | undefined;
  fetchListedItemsByNumber?: ListedItemsFetcher | undefined;
}

interface OpenDetail {
  item: DetailItem;
  fetchPromise: Promise<DetailResult | null> | null;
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
  const chooseForge = (repository: RepositoryReference) => forges[repository.forgeId];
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
  private listsByProject = new Map<string, CachedLists>();
  private openDetailsByProject = new Map<string, OpenDetail>();
  private details = new DetailCache();
  private choicesByProject = new Map<string, { request: LatestRequest; choices: ShownRepositoryChoices }>();
  private bindingGenerationsByProject = new Map<string, number>();
  private presence: ForgeSidebarPresence | null = null;
  private updates = new BackgroundUpdates(projectId => this.updateListAndOpenDetail(projectId));
  private rowRest = new RowRest();
  private fetchesByTab: FetchesByTab;
  constructor(
    forges: Forges,
    private projects: SidebarProjects,
    private emit: (event: ForgeSidebarEvent) => void,
  ) {
    this.fetchesByTab = createFetchesByTab(forges);
  }

  async reportPresence(presence: ForgeSidebarPresence) {
    const reported = forgeSidebarPresenceSchema.parse(presence);
    if (!reported.visible) this.openDetailsByProject.delete(reported.projectId);
    if (!reported.visible && this.presence && this.presence.projectId !== reported.projectId) return;
    const previousWatchedProjectId = this.findWatchedProjectId();
    this.presence = reported;
    const watchedProjectId = this.findWatchedProjectId();
    if (watchedProjectId !== previousWatchedProjectId) await this.updates.updateNowAndSchedule(watchedProjectId);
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
      const loaded = cached.lists[requested.tab].loadedList;
      const cachedFilterLoaded = !!loaded && isSameFilter(loaded.filter, requested.filter);
      await this.fetchList(
        { projectId, cached, tab: requested.tab },
        { filter: requested.filter, combine: cachedFilterLoaded ? 'update' : 'replace' },
      );
    });
  }
  async recordItemsInView(projectId: string, numbers: number[]) {
    const cached = this.listsByProject.get(projectId);
    if (cached) cached.inView = z.array(itemNumberSchema).parse(numbers);
  }
  async fetchNextPage(projectId: string) {
    const cached = this.findListsAndMarkRecent(projectId);
    const loaded = cached?.lists[cached.view.tab].loadedList;
    if (!cached || !loaded?.nextCursor) return;
    await this.fetchList({ projectId, cached, tab: cached.view.tab }, { filter: loaded.filter, combine: 'append' });
  }
  async refetchListAndOpenDetail(projectId: string) {
    const cached = this.findListsAndMarkRecent(projectId);
    await Promise.all([
      cached &&
        this.fetchList(
          { projectId, cached, tab: cached.view.tab },
          { filter: cached.view.filter, combine: 'replace', pageCount: countPagesThroughView(cached) },
        ),
      this.refetchOpenDetail(projectId),
    ]);
  }
  async showDetail(projectId: string, item: DetailItem | null) {
    if (item === null) {
      this.openDetailsByProject.delete(projectId);
      return;
    }
    const requested = detailItemSchema.parse(item);
    await this.callWithBoundRepository(projectId, async () => {
      const cachedDetail = this.details.findAndMarkRecent(projectId, requested);
      if (cachedDetail)
        this.emit({
          kind: 'forgeDetail',
          projectId,
          detail: { item: requested, result: cachedDetail, refetchError: null },
        });
      if (cachedDetail && this.details.markOpenedIfUnopened(projectId, requested)) {
        this.openDetailsByProject.set(projectId, { item: requested, fetchPromise: null });
        return;
      }
      await this.fetchOpenDetailAndSyncRow(projectId, requested, noListedItemNumbersRefetching);
    });
  }
  async refetchChangedItem(projectId: string, item: DetailItem) {
    const changed = detailItemSchema.parse(item);
    const open = this.openDetailsByProject.get(projectId);
    const opened = !!open && isSameItem(open.item, changed);
    if (!opened) this.details.discardItem(projectId, changed);
    const cached = this.listsByProject.get(projectId);
    const tab = toListTab(changed);
    await Promise.all([
      opened && this.openAndFetchDetail(projectId, changed),
      cached && this.refetchListedItems({ projectId, cached, tab }, [changed.number]),
    ]);
  }
  scheduleDetailPrefetch(projectId: string, item: DetailItem | null) {
    const restedItem = item && detailItemSchema.parse(item);
    return this.rowRest.restOn(restedItem && (() => this.prefetchDetail(projectId, restedItem)));
  }
  async showRepositoryChoices(projectId: string) {
    const choicesPromise = this.projects.fetchRepositoryChoices(projectId);
    const request = this.choicesByProject.get(projectId)?.request ?? new LatestRequest();
    const ticket = request.start();
    this.choicesByProject.set(projectId, { request, choices: null });
    this.emit({ kind: 'repositoryChoices', projectId, choices: null });
    const choices = await choicesPromise;
    if (!this.choicesByProject.get(projectId)?.request.finish(ticket)) return;
    this.choicesByProject.set(projectId, { request, choices });
    this.emit({ kind: 'repositoryChoices', projectId, choices });
  }
  discardProjectData(projectId: string) {
    this.bindingGenerationsByProject.set(projectId, (this.bindingGenerationsByProject.get(projectId) ?? 0) + 1);
    this.listsByProject.delete(projectId);
    this.updates.discardProject(projectId);
    this.openDetailsByProject.delete(projectId);
    this.choicesByProject.delete(projectId);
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
      ? pickListedItemNumbersToRead(updating.lists[updating.view.tab].loadedList, updating.inView)
      : [];
    await Promise.all([
      cached && (updating ? this.updateList(projectId, updating) : cached.latestFetch),
      this.refetchOpenDetailAndSyncRow(projectId, listedItemNumbersRefetching),
    ]);
  }
  private refetchOpenDetail(projectId: string) {
    const open = this.openDetailsByProject.get(projectId);
    return open && (open.fetchPromise ?? this.openAndFetchDetail(projectId, open.item));
  }
  private refetchOpenDetailAndSyncRow(projectId: string, listedItemNumbersRefetching: readonly number[]) {
    const open = this.openDetailsByProject.get(projectId);
    return (
      open && (open.fetchPromise ?? this.fetchOpenDetailAndSyncRow(projectId, open.item, listedItemNumbersRefetching))
    );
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
    const refetchedListedItems = await this.fetchListedItemsByNumber(cachedTab, numbers);
    const { loadedList } = cached.lists[tab];
    if (!refetchedListedItems || !loadedList) return;
    if (!refetchedListedItems.ok) return this.storeFailure(cachedTab, refetchedListedItems);
    const items = substituteFreshItems<ForgeListItems[ForgeListTab]>(loadedList.items, refetchedListedItems.value);
    this.storeAndEmitLists(projectId, cached, {
      ...cached.lists,
      [tab]: { ...cached.lists[tab], loadedList: { ...loadedList, items } },
    });
  }
  private fetchListedItemsByNumber({ projectId, cached, tab }: CachedTab, numbers: number[]) {
    return this.callWithBoundRepository(projectId, async repository => {
      const before = cached.lists[tab].loadedList;
      const requestedNumbers = pickListedItemNumbersToRead(before, numbers);
      if (!before || !requestedNumbers.length) return null;
      const generation = this.bindingGenerationsByProject.get(projectId);
      const read: ForgeResult<ForgeListItems[ForgeListTab][]> = await this.fetchesByTab[tab].fetchByNumber(
        repository,
        requestedNumbers,
      );
      const loaded = cached.lists[tab].loadedList;
      if (
        this.listsByProject.get(projectId) !== cached ||
        this.bindingGenerationsByProject.get(projectId) !== generation
      )
        return null;
      if (!loaded || !isSameFilter(loaded.filter, before.filter)) return null;
      return read;
    });
  }
  private storeFailure({ projectId, cached, tab }: CachedTab, failed: FailedPage) {
    if (this.listsByProject.get(projectId) !== cached || cached.lists[tab].failedPage) return;
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, [tab]: { ...cached.lists[tab], failed } });
  }
  private findListsAndMarkRecent(projectId: string) {
    const cached = this.listsByProject.get(projectId);
    if (cached) {
      this.listsByProject.delete(projectId);
      this.listsByProject.set(projectId, cached);
    }
    return cached;
  }
  private addListsEvictingOldest(projectId: string, view: ForgeListView) {
    const cached = createEmptyLists(view);
    this.listsByProject.set(projectId, cached);
    for (const oldest of this.listsByProject.keys()) {
      if (this.listsByProject.size <= cachedProjectCount) break;
      this.listsByProject.delete(oldest);
      this.openDetailsByProject.delete(oldest);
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
    { filter, combine, pageCount = 1, fetchListedItemsByNumber }: ListLoad,
  ) {
    let pagesLeft = pageCount;
    const before = narrowToTabList(cached.lists, tab);
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, loading: true });
    const items: ForgeListItems[T][] = [];
    const fetchedPageEnds: number[] = [];
    let cursor = combine === 'append' ? (before.loadedList?.nextCursor ?? null) : null;
    let labels = cursor === null ? null : (before.loadedList?.labels ?? null);
    const firstPagePromise = narrowToTabFetches(this.fetchesByTab, tab).fetchPage(repository, { filter, cursor });
    const listedItemsPromise = fetchListedItemsByNumber ? fetchListedItemsByNumber() : null;
    let page = await firstPagePromise;
    for (;;) {
      if (!cached.request.isLatest(ticket) || this.listsByProject.get(projectId) !== cached) return;
      if (!page.ok) break;
      labels ??= page.value.labels;
      items.push(...page.value.items);
      fetchedPageEnds.push(items.length);
      if (!(cursor = page.value.nextCursor) || --pagesLeft < 1) break;
      page = await narrowToTabFetches(this.fetchesByTab, tab).fetchPage(repository, { filter, cursor });
    }
    const refetchedListedItems = listedItemsPromise && (await listedItemsPromise);
    if (!cached.request.isLatest(ticket) || this.listsByProject.get(projectId) !== cached) return;
    cached.request.finish(ticket);
    const lastPage = page.ok && labels ? { ...page, value: { ...page.value, labels } } : page;
    const combined = combineFetchedPages(
      { tabList: narrowToTabList(cached.lists, tab), pageEnds: cached.pageEnds[tab] },
      { filter, combine, lastPage, items, fetchedPageEnds },
    );
    cached.pageEnds[tab] = combined.pageEnds;
    const combinedTabList = listedItemsPromise
      ? applyRefetchedListedItems(combined.tabList, refetchedListedItems)
      : combined.tabList;
    this.storeAndEmitLists(projectId, cached, { ...cached.lists, [tab]: combinedTabList, loading: false });
  }
  private async prefetchDetail(projectId: string, item: DetailItem) {
    if (this.findWatchedProjectId() !== projectId || this.details.hasResultOrPrefetch(projectId, item)) return;
    const open = this.openDetailsByProject.get(projectId);
    if (open && isSameItem(open.item, item)) return;
    await this.callWithBoundRepository(projectId, repository =>
      this.details.storePrefetch(
        projectId,
        item,
        this.fetchesByTab[toListTab(item)].fetchDetail(repository, item.number),
      ),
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
    const open: OpenDetail = { item, fetchPromise: null };
    this.openDetailsByProject.set(projectId, open);
    open.fetchPromise = this.callWithBoundRepository(projectId, repository =>
      this.fetchOpenDetail(repository, projectId, open),
    ).finally(() => (open.fetchPromise = null));
    return open.fetchPromise;
  }
  private async fetchOpenDetail(repository: RepositoryReference, projectId: string, open: OpenDetail) {
    const { item } = open;
    const generation = this.bindingGenerationsByProject.get(projectId);
    const result = await (this.details.takePrefetch(projectId, item) ??
      this.fetchesByTab[toListTab(item)].fetchDetail(repository, item.number));
    if (result.ok && this.bindingGenerationsByProject.get(projectId) === generation)
      this.details.storeEvictingOldest(projectId, item, result);
    if (this.openDetailsByProject.get(projectId) !== open) return null;
    const cachedDetail = result.ok ? undefined : this.details.findAndMarkRecent(projectId, item);
    const detail: ShownDetail =
      cachedDetail && !result.ok
        ? { item, result: cachedDetail, refetchError: result.error }
        : { item, result, refetchError: null };
    this.emit({ kind: 'forgeDetail', projectId, detail });
    return result;
  }
  private async refetchDifferingListItem(
    projectId: string,
    item: DetailItem,
    result: Extract<DetailResult, { ok: true }>,
  ) {
    const cached = this.listsByProject.get(projectId);
    const tab = toListTab(item);
    if (!cached || cached.view.tab !== tab) return;
    const row = narrowToTabList(cached.lists, tab).loadedList?.items.find(listed => listed.number === item.number);
    if (!row || hasSameState(row, result.value)) return;
    await this.refetchListedItems({ projectId, cached, tab }, [item.number]);
  }

  private async callWithBoundRepository<T>(projectId: string, read: (repository: RepositoryReference) => Promise<T>) {
    const repository = this.projects.findBoundRepository(projectId);
    return repository ? read(repository) : null;
  }
  private storeAndEmitLists(projectId: string, cached: CachedLists, lists: ForgeLists) {
    cached.lists = lists;
    this.emit({ kind: 'forgeLists', projectId, lists });
  }
}
