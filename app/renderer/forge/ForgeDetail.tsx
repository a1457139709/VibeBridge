import { useCallback, useState, type MouseEvent, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocalization } from '../../packages/localization/renderer';
import { useMainProcessEvents } from '../common/main-process';
import { toNestedMessage } from '../../packages/localization/messages';
import {
  forgeErrorText,
  type DirectAction,
  type ForgeError,
  type ForgeLinks,
  type ForgeResult,
  type IssueDetail,
  type RepositoryReference,
} from '../../packages/forge/contract';
import { isIssueDetail, type ShownDetail } from '../../shared/forge/sidebar-data';
import { type DetailItem } from '../../packages/forge/contract';
import type { ProjectView } from '../../snapshot';
import { findLinkedItem } from '../../packages/forge/renderer';
import { idleActionState, type Actions, type ActionState } from './DirectActions';
import { IssueDocument, type IssueDispatch } from './IssueDetail';
import { PullRequestDocument } from './PullRequestDetail';
import { StaleNotice } from './StaleNotice';
import { hasNoShortcutModifier } from '../../packages/shortcuts/contract';
import { toErrorMessage } from '../../packages/kit/caught-error';

interface Props {
  project: ProjectView & { repository: RepositoryReference };
  item: DetailItem;
  resize(event: ReactPointerEvent<HTMLDivElement>): void;
  canBack: boolean;
  back(): void;
  close(): void;
  open(item: DetailItem): void;
  retry(): void;
  reportChanged(item: DetailItem): void;
  showForgeError(error: ForgeError): void;
  buildIssueDispatch(issue: IssueDetail): IssueDispatch;
}

const kindText = {
  issue: { region: 'issueDetail', crumb: 'issueCrumb' },
  pullRequest: { region: 'pullRequestDetail', crumb: 'pullRequestCrumb' },
} as const;

export function ForgeDetailPane({
  project,
  item,
  resize,
  canBack,
  back,
  close,
  open,
  retry,
  reportChanged,
  showForgeError,
  buildIssueDispatch,
}: Props) {
  const { t, localizeText } = useLocalization();
  const [loaded, setLoaded] = useState<ShownDetail | null>(null);
  const [actionState, setActionState] = useState<ActionState>(idleActionState);
  useMainProcessEvents(event => {
    if (event.kind !== 'forgeDetail' || event.projectId !== project.id) return;
    setLoaded(event.detail);
    setActionState(idleActionState);
  });
  const { kind, number } = item;
  const [shownDocument, setShownDocument] = useState<HTMLDivElement | null>(null);
  const focusAndRecordDocument = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    element.focus({ preventScroll: true });
    setShownDocument(element);
  }, []);
  const closeDetailByKey = (event: React.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      (event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"]'))
    )
      return;
    if (event.key === 'Escape' || (event.key === 'ArrowRight' && hasNoShortcutModifier(event))) {
      event.preventDefault();
      close();
    }
  };
  const forItem = loaded?.item.kind === kind && loaded.item.number === number ? loaded : null;
  const result = forItem?.result ?? null;
  const stale = forItem?.failed ?? null;
  const loadedItem = result?.ok ? result.value : null;
  const perform = async (action: DirectAction) => {
    const performedIn = shownDocument;
    setActionState({ performing: action, failed: null });
    let result: ForgeResult<string>;
    try {
      result = await window.workbench.performDirectAction(project.id, action);
    } catch (error) {
      if (performedIn?.isConnected)
        setActionState({
          performing: null,
          failed: { action, detail: localizeText(toErrorMessage(error)) },
        });
      return;
    }
    if (!performedIn?.isConnected) return;
    if (result.ok) reportChanged(item);
    else if (result.error.kind === 'notInstalled' || result.error.kind === 'loggedOut') showForgeError(result.error);
    else
      setActionState({
        performing: null,
        failed: { action, detail: result.error.detail },
      });
  };
  const actions: Actions = {
    ...actionState,
    perform: action => void perform(action),
    dismiss: () => setActionState(state => ({ ...state, failed: null })),
  };
  const openLinkInSidebar = (links: ForgeLinks) => (event: MouseEvent) => {
    const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : undefined;
    const linked = href ? findLinkedItem(href, links) : null;
    if (!linked || (linked.kind === kind && linked.number === number)) return;
    event.preventDefault();
    open(linked);
  };

  let detailDocument: ReactNode;
  if (!result)
    detailDocument = (
      <p className="forge-empty" role="status">
        {t('loadingDetail', { number })}
      </p>
    );
  else if (!result.ok)
    detailDocument = (
      <div className="forge-sidebar-state">
        <p role="alert">
          {t('detailLoadFailed', {
            number,
            reason: toNestedMessage(forgeErrorText(result.error, project.forge.cli)),
          })}
        </p>
        <button
          onClick={() => {
            setLoaded(null);
            retry();
          }}
        >
          {t('retry')}
        </button>
      </div>
    );
  else if (isIssueDetail(result.value))
    detailDocument = (
      <IssueDocument
        project={project}
        issue={result.value}
        open={open}
        openLinkInSidebar={openLinkInSidebar(result.value.links)}
        actions={actions}
        dispatch={buildIssueDispatch(result.value)}
      />
    );
  else
    detailDocument = (
      <PullRequestDocument
        project={project}
        pullRequest={result.value}
        open={open}
        openLinkInSidebar={openLinkInSidebar(result.value.links)}
        actions={actions}
      />
    );
  return (
    <section className="forge-detail" aria-label={t(kindText[kind].region)} onKeyDown={closeDetailByKey}>
      <div
        className="forge-detail-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeDetail')}
        onPointerDown={resize}
      />
      <header className="forge-detail-bar">
        <button aria-label={t('detailBack')} data-hint={t('detailBack')} disabled={!canBack} onClick={back}>
          ‹
        </button>
        <span className="forge-detail-crumb">{t(kindText[kind].crumb, { number })}</span>
        <span className="forge-spacer" />
        {loadedItem && (
          <a href={loadedItem.url} target="_blank" rel="noreferrer">
            {t('openOnForge', { forge: project.forge.name })}
          </a>
        )}
        <button aria-label={t('closeDetail')} data-hint={t('closeDetail')} onClick={close}>
          ×
        </button>
      </header>
      {stale && <StaleNotice detail={localizeText(forgeErrorText(stale, project.forge.cli))} retry={retry} />}
      <div key={`${kind} ${number}`} className="forge-detail-scroll" ref={focusAndRecordDocument} tabIndex={-1}>
        {detailDocument}
      </div>
    </section>
  );
}
