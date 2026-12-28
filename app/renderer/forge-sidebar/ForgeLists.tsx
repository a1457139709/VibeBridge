import { useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { useLocalization } from '../common/Localization';
import { useMainProcessEvents } from '../common/main-process';
import { useForgeSidebarPresenceReport } from './sidebar-reports';
import { Timeout } from '../common/timer';
import { toNestedMessage } from '../../shared/messages';
import { DispatchMethod } from '../../shared/dispatch-method';
import {
  toForgeErrorMessage,
  type ForgeError,
  type IssueDetail,
  type IssueSummary,
  type ListFilter,
  type RepositoryReference,
  ListState,
} from '../../packages/forge/domain';
import {
  forgeListTabSchema,
  isSameItem,
  type DetailItem,
  ForgeListTab,
  type ForgeLists as ListsData,
  DetailItemKind,
} from '../../packages/forge-sidebar/protocol';
import type { ProjectView } from '../../shared/model';
import { findLatestLocatableRecord } from '../../shared/dispatch-record';
import type { IssueShortcutAction } from '../../shared/settings/shortcuts';
import { toErrorMessage } from '../../shared/caught-error';
import { ForgeDetailPane } from './ForgeDetail';
import type { IssueDispatch } from './IssueDetail';
import { findRelatedIssueRow } from './SubIssueList';
import { FilterBar } from './ForgeFilterBar';
import { DispatchButton, hasDispatchButton, type DispatchHost } from '../dispatch/DispatchMenu';
import { LatestDispatchSkill } from '../dispatch/DispatchRecords';
import { IssueTree, findIssueRowOf, moveOrOpenRow, PullRequestRow, findRowTitleIn } from './ForgeRows';
import { VirtualRows } from './VirtualRows';
import { useScrolledRows } from './scrolled-rows';
import { SidebarHead } from './SidebarHead';
import { presentDataAge } from './data-age';
import { StaleNotice } from './StaleNotice';
import { useRestingRowReport } from './row-resting';

const messageIdsByTab = {
  issues: {
    name: 'issuesTab',
    search: 'searchIssues',
    loadFailed: 'issuesLoadFailed',
    noMatches: 'noMatchingIssues',
    loading: 'loadingIssues',
  },
  pullRequests: {
    name: 'pullRequestsTab',
    search: 'searchPullRequests',
    loadFailed: 'pullRequestsLoadFailed',
    noMatches: 'noMatchingPullRequests',
    loading: 'loadingPullRequests',
  },
} as const;
const allOpenFilter: ListFilter = {
  search: '',
  state: ListState.open,
  labels: [],
};
const noRows = { loadedList: null, failedPage: null };
const nothingLoaded: ListsData = {
  issues: noRows,
  pullRequests: noRows,
  loading: false,
};
interface OpenMenu {
  issueNumber: number;
  place: 'row' | 'detail' | 'related';
}
interface FocusedIssue {
  number: number;
  scope: HTMLElement;
  place: OpenMenu['place'];
}
interface SentListRequest {
  request: string | null;
  searches: Record<ForgeListTab, string | null>;
}
const noListRequestSent: SentListRequest = {
  request: null,
  searches: { issues: null, pullRequests: null },
};
const typingDelayMs = 300;

export interface ListsView {
  tab: ForgeListTab;
  filters: Record<ForgeListTab, ListFilter>;
}
export const defaultListsView: ListsView = {
  tab: ForgeListTab.issues,
  filters: { issues: allOpenFilter, pullRequests: allOpenFilter },
};

export interface DetailHost {
  startResize(event: ReactPointerEvent<HTMLDivElement>): void;
  onDetailOpenChange(open: boolean): void;
}

interface Props {
  project: ProjectView & { repository: RepositoryReference };
  changeBinding(): void;
  detailHost: DetailHost;
  dispatchHost: Omit<DispatchHost, 'onDispatched'>;
  view: ListsView;
  rememberView(view: ListsView): void;
  ref?: Ref<ForgeListsActions>;
}

export interface ForgeListsActions {
  runIssueShortcut(action: IssueShortcutAction): boolean;
}

export function ForgeListsPane({ project, changeBinding, detailHost, dispatchHost, view, rememberView, ref }: Props) {
  const { t, localizeText } = useLocalization();
  const [tab, setTab] = useState<ForgeListTab>(view.tab);
  const [filters, setFilters] = useState<Record<ForgeListTab, ListFilter>>(view.filters);
  const [detailFailure, setDetailFailure] = useState<ForgeError | null>(null);
  const [lists, setLists] = useState<ListsData>(nothingLoaded);
  const { loading } = lists;
  const [detailStack, setDetailStack] = useState<DetailItem[]>([]);
  const detailItem = detailStack.at(-1);
  const findSelectedNumber = (kind: DetailItem['kind']) => (detailItem?.kind === kind ? detailItem.number : undefined);

  const reportFailure = (error: unknown) => dispatchHost.report(toErrorMessage(error));
  const reportRequestFailure = (request: Promise<void>) => void request.catch(reportFailure);
  const {
    scrollArea,
    attachScrollArea,
    updateScrollAreaView,
    rowsHost,
    saveReadingPosition,
    restoreReadingPosition,
    findOrRevealRowTitle,
  } = useScrolledRows(project.id, reportFailure);
  const awaitingFirstRows = useRef(true);
  const focusFirstRow = (shown: ListsData, shownTab: ForgeListTab) => {
    if (!awaitingFirstRows.current || !shown[shownTab].loadedList?.items.length) return;
    awaitingFirstRows.current = false;
    if (document.activeElement === scrollArea?.closest('.forge-sidebar')) findRowTitleIn(scrollArea)?.focus();
  };
  useMainProcessEvents(event => {
    if (event.kind !== 'forgeLists' || event.projectId !== project.id) return;
    flushSync(() => {
      setLists(event.lists);
      if (!event.lists.loading) setDetailFailure(null);
    });
    focusFirstRow(event.lists, tab);
    if (!event.lists.loading) restoreReadingPosition();
  });
  const refresh = () => {
    saveReadingPosition();
    reportRequestFailure(window.workbench.refreshForgeList(project.id));
  };
  const sentDetailItem = useRef<DetailItem | null>(null);
  const showDetail = (item: DetailItem | null) => {
    sentDetailItem.current = item;
    reportRequestFailure(window.workbench.showForgeDetail(project.id, item));
  };
  const showDetailStack = (stack: DetailItem[]) => {
    setDetailStack(stack);
    const top = stack.at(-1) ?? null;
    if (!isSameItem(top, sentDetailItem.current)) showDetail(top && { kind: top.kind, number: top.number });
    detailHost.onDetailOpenChange(top !== null);
  };
  const openItem = (item: DetailItem) =>
    showDetailStack(isSameItem(detailItem ?? null, item) ? detailStack : [...detailStack, item]);
  useRestingRowReport(scrollArea, item =>
    reportRequestFailure(window.workbench.reportForgeRowResting(project.id, item)),
  );
  const reportItemChanged = (item: DetailItem) =>
    reportRequestFailure(window.workbench.reportForgeItemChanged(project.id, item));
  const [openMenu, setOpenMenu] = useState<OpenMenu>();
  const renderDispatchButton = (issue: Pick<IssueSummary, 'number' | 'title'>, place: OpenMenu['place']) => {
    const isThisMenu = (menu?: OpenMenu) => menu?.issueNumber === issue.number && menu.place === place;
    const host: DispatchHost = {
      ...dispatchHost,
      onDispatched(method) {
        if (method === DispatchMethod.fill) showDetailStack([]);
        reportItemChanged({ kind: DetailItemKind.issue, number: issue.number });
      },
    };
    return (
      <DispatchButton
        project={project}
        issue={issue}
        host={host}
        open={isThisMenu(openMenu)}
        setOpen={open =>
          setOpenMenu(current => {
            if (open) return { issueNumber: issue.number, place };
            return isThisMenu(current) ? undefined : current;
          })
        }
      />
    );
  };
  const filterDispatchRecordsOf = (issueNumber: number) =>
    project.dispatchRecords.filter(record => record.issueNumber === issueNumber);
  const renderIssueAction = (issue: IssueSummary) => (
    <>
      {renderDispatchButton(issue, 'row')}
      <LatestDispatchSkill records={filterDispatchRecordsOf(issue.number)} host={dispatchHost} />
    </>
  );
  const buildIssueDispatch = (issue: IssueDetail): IssueDispatch => ({
    button: renderDispatchButton(issue, 'detail'),
    records: filterDispatchRecordsOf(issue.number),
    host: dispatchHost,
    related: {
      button: related => renderDispatchButton(related, 'related'),
      openMenu: issueNumber => setOpenMenu({ issueNumber, place: 'related' }),
    },
  });
  const findFocusedIssue = (focus: Element | null): FocusedIssue | undefined => {
    const related = findRelatedIssueRow(focus);
    if (related)
      return related.number === null ? undefined : { number: related.number, scope: related.row, place: 'related' };
    const row = findIssueRowOf(focus);
    if (row) return { number: row.number, scope: row.row, place: 'row' };
    const detailPane = focus?.closest<HTMLElement>('.forge-detail');
    if (detailPane && detailItem?.kind === DetailItemKind.issue)
      return { number: detailItem.number, scope: detailPane, place: 'detail' };
    return undefined;
  };
  useImperativeHandle(ref, () => ({
    runIssueShortcut(action) {
      const focusedIssue = findFocusedIssue(document.activeElement);
      if (!focusedIssue) return false;
      if (action === 'locateDispatchedPanel') {
        const location = findLatestLocatableRecord(filterDispatchRecordsOf(focusedIssue.number))?.location;
        if (location) dispatchHost.locatePanel(location.projectId, location.panelId);
        return true;
      }
      if (!hasDispatchButton(focusedIssue.scope)) return false;
      setOpenMenu({ issueNumber: focusedIssue.number, place: focusedIssue.place });
      return true;
    },
  }));
  const closeDetail = () => {
    const title = detailStack
      .toReversed()
      .map(item => findOrRevealRowTitle(item, tab))
      .find(Boolean);
    showDetailStack([]);
    (title ?? scrollArea)?.focus();
  };
  const openFromList = (item: DetailItem) => {
    const only = detailStack.length === 1 ? detailStack[0] : undefined;
    if (only?.kind === item.kind && only.number === item.number) closeDetail();
    else showDetailStack([item]);
  };
  const showForgeError = (error: ForgeError) => setDetailFailure(error);
  const chooseTab = (chosen: ForgeListTab) => {
    setTab(chosen);
    rememberView({ tab: chosen, filters });
    focusFirstRow(lists, chosen);
  };

  const [sentListRequest, setSentListRequest] = useState<SentListRequest>(noListRequestSent);
  const listRequest = JSON.stringify({ tab, filter: filters[tab] });
  const lastSearch = sentListRequest.searches[tab];
  const typing = lastSearch !== null && lastSearch !== filters[tab].search;
  const showList = () => {
    const filter = filters[tab];
    setSentListRequest(last => ({
      request: listRequest,
      searches: { ...last.searches, [tab]: filter.search },
    }));
    reportRequestFailure(window.workbench.showForgeList(project.id, { tab, filter }));
  };
  useForgeSidebarPresenceReport(project.id, reportFailure);

  const { forge } = project;
  const { loadedList } = lists[tab];
  const error = detailFailure ?? lists[tab].failedPage?.error;
  const retryButton = (
    <button onClick={refresh} disabled={loading}>
      {t('retry')}
    </button>
  );
  const head = (
    <>
      {sentListRequest.request !== listRequest && (
        <Timeout key={listRequest} delayMs={typing ? typingDelayMs : 0} onTimeout={showList} />
      )}
      <SidebarHead
        title={project.repository.path}
        refresh={refresh}
        loading={loading}
        changeBinding={changeBinding}
        dataAge={presentDataAge({
          loaded: loadedList,
          filter: filters[tab],
          loading: loading || sentListRequest.request !== listRequest,
          failed: lists[tab].failedPage !== null,
        })}
      />
    </>
  );
  const renderInSidebarState = (body: React.ReactNode) => (
    <>
      {head}
      <div className="forge-sidebar-state">{body}</div>
    </>
  );

  if (error?.kind === 'notInstalled')
    return renderInSidebarState(
      <>
        <p role="alert">{t('forgeCliMissing', { cli: forge.cli })}</p>
        <a href={forge.installUrl} target="_blank" rel="noreferrer">
          {t('installInstructions')}
        </a>
        {retryButton}
      </>,
    );
  if (error?.kind === 'loggedOut')
    return renderInSidebarState(
      <>
        <p role="alert">{t('forgeCliLoggedOut', { cli: forge.cli })}</p>
        <button onClick={() => void navigator.clipboard.writeText(forge.loginCommand)}>
          {t('copyCommand', { command: forge.loginCommand })}
        </button>
        {retryButton}
      </>,
    );
  if (error?.kind === 'inaccessible')
    return renderInSidebarState(
      <>
        <p role="alert">
          {error.account === null
            ? t('repositoryInaccessibleNoAccount', {
                repository: project.repository.path,
                cli: forge.cli,
              })
            : t('repositoryInaccessible', {
                repository: project.repository.path,
                cli: forge.cli,
                account: error.account,
              })}
        </p>
        {retryButton}
        <button onClick={changeBinding}>{t('changeBinding')}</button>
      </>,
    );
  const tabMessageIds = messageIdsByTab[tab];
  if (error && !loadedList)
    return renderInSidebarState(
      <>
        <p role="alert">
          {t(tabMessageIds.loadFailed, {
            reason: toNestedMessage(toForgeErrorMessage(error, forge.cli)),
          })}
        </p>
        {retryButton}
      </>,
    );

  const filter = filters[tab];
  const setFilter = (update: (filter: ListFilter) => ListFilter) => {
    const changedFilters = { ...filters, [tab]: update(filters[tab]) };
    setFilters(changedFilters);
    rememberView({ tab, filters: changedFilters });
  };
  const addLabel = (name: string) =>
    setFilter(f => (f.labels.includes(name) ? f : { ...f, labels: [...f.labels, name] }));
  const pullRequests = lists.pullRequests.loadedList;
  return (
    <>
      {head}
      {error && (
        <StaleNotice detail={localizeText(toForgeErrorMessage(error, forge.cli))} retry={refresh} disabled={loading} />
      )}
      <nav className="forge-tabs" role="tablist" aria-label={t('sidebarTabs')}>
        {forgeListTabSchema.options.map(item => (
          <button
            key={item}
            role="tab"
            aria-selected={tab === item}
            className={tab === item ? 'on' : ''}
            onClick={() => chooseTab(item)}
          >
            {t(messageIdsByTab[item].name)}
          </button>
        ))}
      </nav>
      <FilterBar
        key={tab}
        searchLabel={t(tabMessageIds.search)}
        filter={filter}
        setFilter={setFilter}
        labels={loadedList?.labels ?? []}
        counts={loadedList?.counts ?? null}
      />
      <div
        className="forge-scroll"
        ref={attachScrollArea}
        tabIndex={-1}
        onKeyDown={moveOrOpenRow}
        onScroll={updateScrollAreaView}
      >
        {lists.issues.loadedList && tab === ForgeListTab.issues && (
          <IssueTree
            rowsHost={rowsHost}
            issues={lists.issues.loadedList.items}
            listState={lists.issues.loadedList.filter.state}
            capabilities={project.capabilities}
            forge={project.forge.name}
            selectedNumber={findSelectedNumber(DetailItemKind.issue)}
            open={number => openFromList({ kind: DetailItemKind.issue, number })}
            addLabel={addLabel}
            renderAction={renderIssueAction}
          />
        )}
        {pullRequests && tab === ForgeListTab.pullRequests && (
          <VirtualRows
            host={rowsHost}
            keys={pullRequests.items.map(item => item.number)}
            renderRow={(index, measure) => {
              const item = pullRequests.items[index];
              return (
                <li key={item.number} ref={measure}>
                  <PullRequestRow
                    pullRequest={item}
                    selected={item.number === findSelectedNumber(DetailItemKind.pullRequest)}
                    open={() =>
                      openFromList({
                        kind: DetailItemKind.pullRequest,
                        number: item.number,
                      })
                    }
                    addLabel={addLabel}
                  />
                </li>
              );
            }}
            className="forge-rows"
            aria-label={t(tabMessageIds.name)}
          />
        )}
        {loadedList && !loadedList.items.length && (
          <p className="forge-empty" role="status">
            {t(tabMessageIds.noMatches)}
          </p>
        )}
        {!loadedList && (
          <p className="forge-empty" role="status">
            {t(tabMessageIds.loading)}
          </p>
        )}
        {loadedList?.nextCursor && (
          <button
            className="forge-more"
            disabled={loading}
            onClick={() => reportRequestFailure(window.workbench.loadMoreForgeList(project.id))}
          >
            {t('loadMore')}
          </button>
        )}
      </div>
      {detailItem && (
        <ForgeDetailPane
          project={project}
          item={detailItem}
          resize={detailHost.startResize}
          canBack={detailStack.length > 1}
          back={() => showDetailStack(detailStack.slice(0, -1))}
          close={closeDetail}
          open={openItem}
          retry={() => showDetail(detailItem)}
          reportChanged={reportItemChanged}
          showForgeError={showForgeError}
          buildIssueDispatch={buildIssueDispatch}
        />
      )}
    </>
  );
}
