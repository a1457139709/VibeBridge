import { z } from 'zod';
import {
  itemNumberSchema,
  itemsPerRead,
  sameFilter,
  type ForgeResult,
  type ListFilter,
  type ListPage,
  type ListQuery,
  type RepositoryChoices,
  type RepositoryReference,
} from '../../shared/forge/forge';
import {
  DetailItemKind,
  ForgeListTab,
  detailItemSchema,
  forgeListViewSchema,
  forgeSidebarPresenceSchema,
  sameItem,
  sameState,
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
} from '../../shared/forge/sidebar-data';
import { DetailCache } from './detail-cache';
import {
  emptyLists,
  joinedPages,
  pagesThroughView,
  replacedInPlace,
  updatedWithListedItems,
  type Joining,
  type CachedLists,
} from './list-cache';
import { RowRest } from './row-rest';
import { BackgroundUpdates } from './background-updates';
import type { Forges } from './forges';
import { LatestRequest, type RequestTicket } from '../../shared/latest-request';

export interface SidebarProjects {
  boundRepository(projectId: string): RepositoryReference | null;
  repositoryChoices(projectId: string): Promise<ForgeResult<RepositoryChoices>>;
}

const projectsCached = 5;
type ListedItemsRereader = () => Promise<ForgeResult<ForgeListItems[ForgeListTab][]> | null>;
const noListedItemNumbersRereading: readonly number[] = [];

interface CachedTab<T extends ForgeListTab = ForgeListTab> {
  projectId: string;
  shown: CachedLists;
  tab: T;
}

interface ListLoad {
  filter: ListFilter;
  joining: Joining;
  pages?: number | undefined;
  rereadListedItems?: ListedItemsRereader | undefined;
}

interface OpenDetail {
  item: DetailItem;
  reading: Promise<DetailResult | null> | null;
}

const listedItemNumbersAmong = (loaded: LoadedList<{ number: number }> | null, numbers: number[]) => {
  const held = new Set(loaded?.items.map(row => row.number));
  return numbers.filter(number => held.has(number)).slice(0, itemsPerRead);
};
const tabOf = (item: DetailItem): ForgeListTab =>
  item.kind === DetailItemKind.issue ? ForgeListTab.issues : ForgeListTab.pullRequests;
interface TabReads<T extends ForgeListTab> {
  page(repository: RepositoryReference, query: ListQuery): Promise<ForgeResult<ListPage<ForgeListItems[T]>>>;
  byNumber(repository: RepositoryReference, numbers: number[]): Promise<ForgeResult<ForgeListItems[T][]>>;
  detail(repository: RepositoryReference, number: number): Promise<DetailResult>;
}
type ReadsByTab = { [K in ForgeListTab]: TabReads<K> };
function readsByTab(forges: Forges): ReadsByTab {
  const forgeOf = (repository: RepositoryReference) => forges[repository.forge];
  return {
    issues: {
      page: (repository, query) => forgeOf(repository).fetchIssuePage(repository, query),
      byNumber: (repository, numbers) => forgeOf(repository).fetchIssuesByNumber(repository, numbers),
      detail: (repository, number) => forgeOf(repository).fetchIssueDetail(repository, number),
    },
    pullRequests: {
      page: (repository, query) => forgeOf(repository).fetchPullRequestPage(repository, query),
      byNumber: (repository, numbers) => forgeOf(repository).fetchPullRequestsByNumber(repository, numbers),
      detail: (repository, number) => forgeOf(repository).fetchPullRequestDetail(repository, number),
    },
  };
}
function tabReads<T extends ForgeListTab>(reads: ReadsByTab, tab: T): TabReads<T> {
  const tabs: { [K in ForgeListTab]: TabReads<K> } = reads;
  return tabs[tab];
}
function tabList<T extends ForgeListTab>(lists: ForgeLists, tab: T): TabList<ForgeListItems[T]> {
  const tabs: { [K in ForgeListTab]: TabList<ForgeListItems[K]> } = lists;
  return tabs[tab];
}

export class ForgeSidebarData {
  private lists = new Map<string, CachedLists>();
  private openDetails = new Map<string, OpenDetail>();
  private details = new DetailCache();
  private choices = new Map<string, { request: LatestRequest; choices: ShownRepositoryChoices }>();
  private bindings = new Map<string, number>();
  private presence: ForgeSidebarPresence | null = null;
  private updates = new BackgroundUpdates(projectId => this.updateShownData(projectId));
  private rowRest = new RowRest();
  private reads: ReadsByTab;
  constructor(
    forges: Forges,
    private projects: SidebarProjects,
    private emit: (event: ForgeSidebarEvent) => void,
  ) {
    this.reads = readsByTab(forges);
  }

  async reportPresence(presence: ForgeSidebarPresence) {
    const reported = forgeSidebarPresenceSchema.parse(presence);
    if (!reported.visible) this.openDetails.delete(reported.projectId);
    if (!reported.visible && this.presence && this.presence.projectId !== reported.projectId) return;
    const before = this.watched();
    this.presence = reported;
    const watched = this.watched();
    if (watched !== before) await this.updates.watch(watched);
  }
  async showList(projectId: string, view: ForgeListView) {
    const declared = forgeListViewSchema.parse(view);
    await this.whenBound(projectId, async () => {
      const cachedLists = this.useLists(projectId);
      if (
        cachedLists &&
        cachedLists.view.tab === declared.tab &&
        sameFilter(cachedLists.view.filter, declared.filter)
      ) {
        this.settle(projectId, cachedLists, cachedLists.lists);
        await cachedLists.settled;
        return;
      }
      const shown = cachedLists ?? this.add(projectId, declared);
      shown.view = declared;
      const loaded = shown.lists[declared.tab].loaded;
      const cachedFilterLoaded = !!loaded && sameFilter(loaded.filter, declared.filter);
      await this.load(
        { projectId, shown, tab: declared.tab },
        { filter: declared.filter, joining: cachedFilterLoaded ? 'update' : 'replace' },
      );
    });
  }
  async showItems(projectId: string, numbers: number[]) {
    const shown = this.lists.get(projectId);
    if (shown) shown.inView = z.array(itemNumberSchema).parse(numbers);
  }
  async loadMore(projectId: string) {
    const shown = this.useLists(projectId);
    const loaded = shown?.lists[shown.view.tab].loaded;
    if (!shown || !loaded?.nextCursor) return;
    await this.load({ projectId, shown, tab: shown.view.tab }, { filter: loaded.filter, joining: 'append' });
  }
  async refresh(projectId: string) {
    const shown = this.useLists(projectId);
    await Promise.all([
      shown &&
        this.load(
          { projectId, shown, tab: shown.view.tab },
          { filter: shown.view.filter, joining: 'replace', pages: pagesThroughView(shown) },
        ),
      this.rereadOpenDetail(projectId),
    ]);
  }
  async showDetail(projectId: string, item: DetailItem | null) {
    if (item === null) {
      this.openDetails.delete(projectId);
      return;
    }
    const declared = detailItemSchema.parse(item);
    await this.whenBound(projectId, async () => {
      const cached = this.details.use(projectId, declared);
      if (cached)
        this.emit({ kind: 'forgeDetail', projectId, detail: { item: declared, result: cached, failed: null } });
      if (cached && this.details.openUnopened(projectId, declared)) {
        this.openDetails.set(projectId, { item: declared, reading: null });
        return;
      }
      await this.loadDetailMatchingList(projectId, declared, noListedItemNumbersRereading);
    });
  }
  async reloadChanged(projectId: string, item: DetailItem) {
    const changed = detailItemSchema.parse(item);
    const open = this.openDetails.get(projectId);
    const opened = !!open && sameItem(open.item, changed);
    if (!opened) this.details.drop(projectId, changed);
    const shown = this.lists.get(projectId);
    const tab = tabOf(changed);
    await Promise.all([
      opened && this.loadDetail(projectId, changed),
      shown && this.loadByNumber({ projectId, shown, tab }, [changed.number]),
    ]);
  }
  reportRestingOn(projectId: string, item: DetailItem | null) {
    const rested = item && detailItemSchema.parse(item);
    return this.rowRest.restOn(rested && (() => this.readAhead(projectId, rested)));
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
  forget(projectId: string) {
    this.bindings.set(projectId, (this.bindings.get(projectId) ?? 0) + 1);
    this.lists.delete(projectId);
    this.updates.forget(projectId);
    this.openDetails.delete(projectId);
    this.choices.delete(projectId);
    this.details.forget(projectId);
  }

  private watched() {
    const presence = this.presence;
    return presence?.visible && presence.foreground ? presence.projectId : null;
  }
  private async updateShownData(projectId: string) {
    const shown = this.useLists(projectId);
    const updating = shown && !shown.request.pending ? shown : null;
    const listedItemNumbersRereading = updating
      ? listedItemNumbersAmong(updating.lists[updating.view.tab].loaded, updating.inView)
      : [];
    await Promise.all([
      shown && (updating ? this.updateShownTab(projectId, updating) : shown.settled),
      this.rereadOpenDetailMatchingList(projectId, listedItemNumbersRereading),
    ]);
  }
  private rereadOpenDetail(projectId: string) {
    const open = this.openDetails.get(projectId);
    return open && (open.reading ?? this.loadDetail(projectId, open.item));
  }
  private rereadOpenDetailMatchingList(projectId: string, listedItemNumbersRereading: readonly number[]) {
    const open = this.openDetails.get(projectId);
    return open && (open.reading ?? this.loadDetailMatchingList(projectId, open.item, listedItemNumbersRereading));
  }
  private async updateShownTab(projectId: string, shown: CachedLists) {
    const cachedTab = { projectId, shown, tab: shown.view.tab };
    await this.load(cachedTab, {
      filter: shown.view.filter,
      joining: 'update',
      rereadListedItems: () => this.rereadListedItems(cachedTab, shown.inView),
    });
  }
  private async loadByNumber(cachedTab: CachedTab, numbers: number[]) {
    const { projectId, shown, tab } = cachedTab;
    const listedItemsRead = await this.rereadListedItems(cachedTab, numbers);
    const { loaded } = shown.lists[tab];
    if (!listedItemsRead || !loaded) return;
    if (!listedItemsRead.ok) return this.storeFailure(cachedTab, listedItemsRead);
    const items = replacedInPlace<ForgeListItems[ForgeListTab]>(loaded.items, listedItemsRead.value);
    this.settle(projectId, shown, { ...shown.lists, [tab]: { ...shown.lists[tab], loaded: { ...loaded, items } } });
  }
  private rereadListedItems({ projectId, shown, tab }: CachedTab, numbers: number[]) {
    return this.whenBound(projectId, async repository => {
      const before = shown.lists[tab].loaded;
      const asked = listedItemNumbersAmong(before, numbers);
      if (!before || !asked.length) return null;
      const binding = this.bindings.get(projectId);
      const read: ForgeResult<ForgeListItems[ForgeListTab][]> = await this.reads[tab].byNumber(repository, asked);
      const loaded = shown.lists[tab].loaded;
      if (this.lists.get(projectId) !== shown || this.bindings.get(projectId) !== binding) return null;
      if (!loaded || !sameFilter(loaded.filter, before.filter)) return null;
      return read;
    });
  }
  private storeFailure({ projectId, shown, tab }: CachedTab, failed: FailedPage) {
    if (this.lists.get(projectId) !== shown || shown.lists[tab].failed) return;
    this.settle(projectId, shown, { ...shown.lists, [tab]: { ...shown.lists[tab], failed } });
  }
  private useLists(projectId: string) {
    const shown = this.lists.get(projectId);
    if (shown) {
      this.lists.delete(projectId);
      this.lists.set(projectId, shown);
    }
    return shown;
  }
  private add(projectId: string, view: ForgeListView) {
    const shown = emptyLists(view);
    this.lists.set(projectId, shown);
    for (const oldest of this.lists.keys()) {
      if (this.lists.size <= projectsCached) break;
      this.lists.delete(oldest);
      this.openDetails.delete(oldest);
      this.updates.forget(oldest);
    }
    return shown;
  }
  private load<T extends ForgeListTab>(cachedTab: CachedTab<T>, listLoad: ListLoad) {
    const { shown } = cachedTab;
    shown.settled = this.loadPages(cachedTab, shown.request.start(), listLoad);
    return shown.settled;
  }
  private async loadPages<T extends ForgeListTab>(cachedTab: CachedTab<T>, ticket: RequestTicket, listLoad: ListLoad) {
    await this.whenBound(cachedTab.projectId, repository =>
      this.loadBoundPages({ ...cachedTab, repository }, ticket, listLoad),
    );
  }
  private async loadBoundPages<T extends ForgeListTab>(
    { repository, projectId, shown, tab }: CachedTab<T> & { repository: RepositoryReference },
    ticket: RequestTicket,
    { filter, joining, pages = 1, rereadListedItems }: ListLoad,
  ) {
    let pagesLeft = pages;
    const before = tabList(shown.lists, tab);
    this.settle(projectId, shown, { ...shown.lists, loading: true });
    const items: ForgeListItems[T][] = [];
    const fetchedPageEnds: number[] = [];
    let cursor = joining === 'append' ? (before.loaded?.nextCursor ?? null) : null;
    let labels = cursor === null ? null : (before.loaded?.labels ?? null);
    const firstPage = tabReads(this.reads, tab).page(repository, { filter, cursor });
    const listedItemsReading = rereadListedItems ? rereadListedItems() : null;
    let page = await firstPage;
    for (;;) {
      if (!shown.request.isLatest(ticket) || this.lists.get(projectId) !== shown) return;
      if (!page.ok) break;
      labels ??= page.value.labels;
      items.push(...page.value.items);
      fetchedPageEnds.push(items.length);
      if (!(cursor = page.value.nextCursor) || --pagesLeft < 1) break;
      page = await tabReads(this.reads, tab).page(repository, { filter, cursor });
    }
    const listedItemsRead = listedItemsReading && (await listedItemsReading);
    if (!shown.request.isLatest(ticket) || this.lists.get(projectId) !== shown) return;
    shown.request.finish(ticket);
    const last = page.ok && labels ? { ...page, value: { ...page.value, labels } } : page;
    const joined = joinedPages(
      { tabList: tabList(shown.lists, tab), pageEnds: shown.pageEnds[tab] },
      { filter, joining, last, items, fetchedPageEnds },
    );
    shown.pageEnds[tab] = joined.pageEnds;
    const settled = listedItemsReading ? updatedWithListedItems(joined.tabList, listedItemsRead) : joined.tabList;
    this.settle(projectId, shown, { ...shown.lists, [tab]: settled, loading: false });
  }
  private async readAhead(projectId: string, item: DetailItem) {
    if (this.watched() !== projectId || this.details.holds(projectId, item)) return;
    const open = this.openDetails.get(projectId);
    if (open && sameItem(open.item, item)) return;
    await this.whenBound(projectId, repository =>
      this.details.readAhead(projectId, item, this.reads[tabOf(item)].detail(repository, item.number)),
    );
  }
  private async loadDetailMatchingList(
    projectId: string,
    item: DetailItem,
    listedItemNumbersRereading: readonly number[],
  ) {
    const result = await this.loadDetail(projectId, item);
    if (result?.ok && !listedItemNumbersRereading.includes(item.number))
      await this.rereadDifferingListItem(projectId, item, result);
  }
  private loadDetail(projectId: string, item: DetailItem) {
    const open: OpenDetail = { item, reading: null };
    this.openDetails.set(projectId, open);
    open.reading = this.whenBound(projectId, repository => this.readOpenDetail(repository, projectId, open)).finally(
      () => (open.reading = null),
    );
    return open.reading;
  }
  private async readOpenDetail(repository: RepositoryReference, projectId: string, open: OpenDetail) {
    const { item } = open;
    const binding = this.bindings.get(projectId);
    const result = await (this.details.takeReadAhead(projectId, item) ??
      this.reads[tabOf(item)].detail(repository, item.number));
    if (result.ok && this.bindings.get(projectId) === binding) this.details.store(projectId, item, result);
    if (this.openDetails.get(projectId) !== open) return null;
    const cached = result.ok ? undefined : this.details.use(projectId, item);
    const detail: ShownDetail =
      cached && !result.ok ? { item, result: cached, failed: result.error } : { item, result, failed: null };
    this.emit({ kind: 'forgeDetail', projectId, detail });
    return result;
  }
  private async rereadDifferingListItem(
    projectId: string,
    item: DetailItem,
    result: Extract<DetailResult, { ok: true }>,
  ) {
    const shown = this.lists.get(projectId);
    const tab = tabOf(item);
    if (!shown || shown.view.tab !== tab) return;
    const row = tabList(shown.lists, tab).loaded?.items.find(listed => listed.number === item.number);
    if (!row || sameState(row, result.value)) return;
    await this.loadByNumber({ projectId, shown, tab }, [item.number]);
  }

  private async whenBound<T>(projectId: string, read: (repository: RepositoryReference) => Promise<T>) {
    const repository = this.projects.boundRepository(projectId);
    return repository ? read(repository) : null;
  }
  private settle(projectId: string, shown: CachedLists, lists: ForgeLists) {
    shown.lists = lists;
    this.emit({ kind: 'forgeLists', projectId, lists });
  }
}
