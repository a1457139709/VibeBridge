import { z } from 'zod';
import { itemNumberSchema, itemsPerRead, type ListFilter } from '../../shared/forge/forge';
import {
  detailItemSchema,
  forgeListViewSchema,
  forgeSidebarPresenceSchema,
  sameItem,
  type DetailItem,
  type DetailResult,
  type FailedPage,
  type ForgeListItems,
  type ForgeListTab,
  type ForgeListView,
  type ForgeLists,
  type LoadedList,
  type ForgeSidebarPresence,
  type ShownDetail,
  type ShownRepositoryChoices,
  type TabList,
} from '../../shared/forge/sidebar-data';
import { KeptDetails } from './kept-details';
import {
  emptyLists,
  joinedPages,
  pagesThroughRows,
  replacedInPlace,
  sameFilter,
  type Joining,
  type KeptLists,
} from './kept-lists';
import { RowRest } from './row-rest';
import { BackgroundUpdates } from './background-updates';
import { readByNumber, readItem, readPage, readRepositoryChoices, type ForgeSidebarSources } from './sidebar-reads';
import { LatestRequest, type RequestTicket } from '../../shared/latest-request';

const projectsKept = 5;

interface OpenDetail {
  item: DetailItem;
  reading: Promise<DetailResult | null> | null;
}

const sameState = (row: ForgeListItems[ForgeListTab], result: DetailResult) =>
  'issue' in result
    ? row.state === result.issue.state && 'closedAs' in row && row.closedAs === result.issue.closedAs
    : 'pullRequest' in result && row.state === result.pullRequest.state;
const rowsToRead = (loaded: LoadedList<{ number: number }> | null, numbers: number[]) => {
  const held = new Set(loaded?.items.map(row => row.number));
  return numbers.filter(number => held.has(number)).slice(0, itemsPerRead);
};
const tabOf = (item: DetailItem): ForgeListTab => (item.kind === 'issue' ? 'issues' : 'pullRequests');
function tabList<T extends ForgeListTab>(lists: ForgeLists, tab: T): TabList<ForgeListItems[T]> {
  const tabs: { [K in ForgeListTab]: TabList<ForgeListItems[K]> } = lists;
  return tabs[tab];
}

export class ForgeSidebarData {
  private lists = new Map<string, KeptLists>();
  private openDetails = new Map<string, OpenDetail>();
  private details = new KeptDetails();
  private choices = new Map<string, { request: LatestRequest; choices: ShownRepositoryChoices }>();
  private bindings = new Map<string, number>();
  private presence: ForgeSidebarPresence | null = null;
  private updates = new BackgroundUpdates(projectId => this.updateShownData(projectId));
  private rowRest = new RowRest();
  constructor(private sources: ForgeSidebarSources) {}

  async reportPresence(presence: ForgeSidebarPresence) {
    const reported = forgeSidebarPresenceSchema.parse(presence);
    if (!reported.visible) this.openDetails.delete(reported.projectId);
    if (!reported.visible && this.presence && this.presence.projectId !== reported.projectId) return;
    const before = this.watched();
    this.presence = reported;
    const watched = this.watched();
    if (watched !== before) await this.updates.watch(watched);
  }
  showList(projectId: string, view: ForgeListView) {
    const declared = forgeListViewSchema.parse(view);
    const keptLists = this.useLists(projectId);
    if (keptLists && keptLists.view.tab === declared.tab && sameFilter(keptLists.view.filter, declared.filter)) {
      this.settle(projectId, keptLists, keptLists.lists);
      return keptLists.settled;
    }
    const shown = keptLists ?? this.add(projectId, declared);
    shown.view = declared;
    const loaded = shown.lists[declared.tab].loaded;
    const kept = !!loaded && sameFilter(loaded.filter, declared.filter);
    return this.load(projectId, shown, declared.tab, declared.filter, kept ? 'update' : 'replace');
  }
  async showRows(projectId: string, numbers: number[]) {
    const shown = this.lists.get(projectId);
    if (shown) shown.rows = z.array(itemNumberSchema).parse(numbers);
  }
  async loadMore(projectId: string) {
    const shown = this.useLists(projectId);
    const loaded = shown?.lists[shown.view.tab].loaded;
    if (!shown || !loaded?.nextCursor) return;
    return this.load(projectId, shown, shown.view.tab, loaded.filter, 'append');
  }
  async refresh(projectId: string) {
    const shown = this.useLists(projectId);
    await Promise.all([
      shown && this.load(projectId, shown, shown.view.tab, shown.view.filter, 'replace', pagesThroughRows(shown)),
      this.rereadOpenDetail(projectId, []),
    ]);
  }
  async showDetail(projectId: string, item: DetailItem | null) {
    if (item === null) {
      this.openDetails.delete(projectId);
      return;
    }
    const declared = detailItemSchema.parse(item);
    const kept = this.details.use(projectId, declared);
    if (kept)
      this.sources.emit({ kind: 'forgeDetail', projectId, detail: { item: declared, result: kept, failed: null } });
    if (kept && this.details.openUnopened(projectId, declared)) {
      this.openDetails.set(projectId, { item: declared, reading: null });
      return;
    }
    await this.loadDetailMatchingRow(projectId, declared, []);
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
      shown &&
        this.loadByNumber(projectId, shown, tab, [changed.number]).then(
          failed => failed && this.keepFailure(projectId, shown, tab, failed),
        ),
    ]);
  }
  reportRestingOn(projectId: string, item: DetailItem | null) {
    const rested = item && detailItemSchema.parse(item);
    return this.rowRest.restOn(rested && (() => this.readAhead(projectId, rested)));
  }
  async showRepositoryChoices(projectId: string) {
    const request = this.choices.get(projectId)?.request ?? new LatestRequest();
    const ticket = request.start();
    this.choices.set(projectId, { request, choices: null });
    this.sources.emit({ kind: 'repositoryChoices', projectId, choices: null });
    const choices = await readRepositoryChoices(this.sources, projectId);
    if (!this.choices.get(projectId)?.request.finish(ticket)) return;
    this.choices.set(projectId, { request, choices });
    this.sources.emit({ kind: 'repositoryChoices', projectId, choices });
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
    const rowsRead = updating ? rowsToRead(updating.lists[updating.view.tab].loaded, updating.rows) : [];
    await Promise.all([
      shown && (updating ? this.updateShownTab(projectId, updating) : shown.settled),
      this.rereadOpenDetail(projectId, rowsRead),
    ]);
  }
  private rereadOpenDetail(projectId: string, rowsRead: number[]) {
    const open = this.openDetails.get(projectId);
    return open && (open.reading ?? this.loadDetailMatchingRow(projectId, open.item, rowsRead));
  }
  private async updateShownTab(projectId: string, shown: KeptLists) {
    const { tab, filter } = shown.view;
    const [joined, failed] = await Promise.all([
      this.loadJoined(projectId, shown, tab, filter, 'update'),
      this.loadByNumber(projectId, shown, tab, shown.rows),
    ]);
    if (failed) this.keepFailure(projectId, shown, tab, failed);
    else if (joined) this.keepFetched(projectId, shown, tab, filter);
  }
  private keepFetched(projectId: string, shown: KeptLists, tab: ForgeListTab, filter: ListFilter) {
    const { loaded } = shown.lists[tab];
    if (this.lists.get(projectId) !== shown || !loaded || !sameFilter(loaded.filter, filter)) return;
    const fetchedAt = new Date().toISOString();
    this.settle(projectId, shown, { ...shown.lists, [tab]: { ...shown.lists[tab], loaded: { ...loaded, fetchedAt } } });
  }
  private async loadByNumber(projectId: string, shown: KeptLists, tab: ForgeListTab, numbers: number[]) {
    const before = shown.lists[tab].loaded;
    const asked = rowsToRead(before, numbers);
    if (!before || !asked.length) return null;
    const binding = this.bindings.get(projectId);
    const read = await readByNumber(this.sources, projectId, tab, asked);
    const loaded = shown.lists[tab].loaded;
    if (this.lists.get(projectId) !== shown || this.bindings.get(projectId) !== binding) return null;
    if (!loaded || !sameFilter(loaded.filter, before.filter)) return null;
    if (!read.ok) return read;
    const items = replacedInPlace<ForgeListItems[ForgeListTab]>(loaded.items, read.items);
    this.settle(projectId, shown, { ...shown.lists, [tab]: { ...shown.lists[tab], loaded: { ...loaded, items } } });
    return null;
  }
  private keepFailure(projectId: string, shown: KeptLists, tab: ForgeListTab, failed: FailedPage) {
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
      if (this.lists.size <= projectsKept) break;
      this.lists.delete(oldest);
      this.openDetails.delete(oldest);
      this.updates.forget(oldest);
    }
    return shown;
  }
  private load<T extends ForgeListTab>(
    projectId: string,
    shown: KeptLists,
    tab: T,
    filter: ListFilter,
    joining: Joining,
    pages = 1,
  ) {
    void this.loadJoined(projectId, shown, tab, filter, joining, pages);
    return shown.settled;
  }
  private loadJoined<T extends ForgeListTab>(
    projectId: string,
    shown: KeptLists,
    tab: T,
    filter: ListFilter,
    joining: Joining,
    pages = 1,
  ) {
    const loading = this.loadPages(projectId, shown, shown.request.start(), tab, filter, joining, pages);
    shown.settled = loading.then(() => undefined);
    return loading;
  }
  private async loadPages<T extends ForgeListTab>(
    projectId: string,
    shown: KeptLists,
    ticket: RequestTicket,
    tab: T,
    filter: ListFilter,
    joining: Joining,
    pages: number,
  ) {
    const before = tabList(shown.lists, tab);
    this.settle(projectId, shown, { ...shown.lists, loading: true });
    const items: ForgeListItems[T][] = [];
    const pageEnds: number[] = [];
    let cursor = joining === 'append' ? (before.loaded?.nextCursor ?? null) : null;
    let labels = cursor === null ? null : (before.loaded?.labels ?? null);
    let page = await readPage(this.sources, projectId, tab, { filter, cursor });
    for (;;) {
      if (!shown.request.isLatest(ticket) || this.lists.get(projectId) !== shown) return false;
      if (!page.ok) break;
      labels ??= page.labels;
      items.push(...page.items);
      pageEnds.push(items.length);
      if (!(cursor = page.nextCursor) || --pages < 1) break;
      page = await readPage(this.sources, projectId, tab, { filter, cursor });
    }
    shown.request.finish(ticket);
    const last = page.ok && labels ? { ...page, labels } : page;
    const fetchedAt = new Date().toISOString();
    const previous = tabList(shown.lists, tab);
    const joined = joinedPages(previous, shown.pageEnds[tab], filter, joining, last, items, pageEnds, fetchedAt);
    shown.pageEnds[tab] = joined.pageEnds;
    this.settle(projectId, shown, { ...shown.lists, [tab]: joined.rows, loading: false });
    return page.ok;
  }
  private async readAhead(projectId: string, item: DetailItem) {
    if (this.watched() !== projectId || this.details.holds(projectId, item)) return;
    const open = this.openDetails.get(projectId);
    if (open && sameItem(open.item, item)) return;
    await this.details.readAhead(projectId, item, readItem(this.sources, projectId, item));
  }
  private async loadDetailMatchingRow(projectId: string, item: DetailItem, rowsRead: number[]) {
    const result = await this.loadDetail(projectId, item);
    if (result?.ok && !rowsRead.includes(item.number)) await this.rereadDifferingRow(projectId, item, result);
  }
  private loadDetail(projectId: string, item: DetailItem) {
    const open: OpenDetail = { item, reading: null };
    this.openDetails.set(projectId, open);
    open.reading = this.readOpenDetail(projectId, open).finally(() => (open.reading = null));
    return open.reading;
  }
  private async readOpenDetail(projectId: string, open: OpenDetail) {
    const { item } = open;
    const binding = this.bindings.get(projectId);
    const result = await (this.details.takeReadAhead(projectId, item) ?? readItem(this.sources, projectId, item));
    if (result.ok && this.bindings.get(projectId) === binding) this.details.keep(projectId, item, result);
    if (this.openDetails.get(projectId) !== open) return null;
    const kept = result.ok ? undefined : this.details.use(projectId, item);
    const detail: ShownDetail =
      kept && !result.ok ? { item, result: kept, failed: result.failure } : { item, result, failed: null };
    this.sources.emit({ kind: 'forgeDetail', projectId, detail });
    return result;
  }
  private async rereadDifferingRow(projectId: string, item: DetailItem, result: DetailResult) {
    const shown = this.lists.get(projectId);
    const tab = tabOf(item);
    if (!shown || shown.view.tab !== tab) return;
    const row = tabList(shown.lists, tab).loaded?.items.find(listed => listed.number === item.number);
    if (!row || sameState(row, result)) return;
    const failed = await this.loadByNumber(projectId, shown, tab, [item.number]);
    if (failed) this.keepFailure(projectId, shown, tab, failed);
  }

  private settle(projectId: string, shown: KeptLists, lists: ForgeLists) {
    shown.lists = lists;
    this.sources.emit({ kind: 'forgeLists', projectId, lists });
  }
}
