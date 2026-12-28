import { useCallback, useState, type MouseEvent, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocalization } from '../common/Localization';
import { useMainProcessEvents } from '../common/main-process';
import { toNestedMessage } from '../../shared/messages';
import {
  toForgeErrorMessage,
  type DirectAction,
  type ForgeError,
  type ForgeLinks,
  type ForgeResult,
  type IssueDetail,
  type RepositoryReference,
} from '../../packages/forge/domain';
import { isIssueDetail, type DetailItem, type ShownDetail } from '../../packages/forge-sidebar/protocol';
import type { ProjectView } from '../../shared/model';
import { findLinkedItem } from './ForgeDisplay';
import { idleActionState, type Actions, type ActionState } from './DirectActions';
import { IssueDocument, type IssueDispatch } from './IssueDetail';
import { PullRequestDocument } from './PullRequestDetail';
import { StaleNotice } from './StaleNotice';
import { hasNoShortcutModifier } from '../../shared/settings/shortcuts';
import { toErrorMessage } from '../../shared/caught-error';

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

const messageIdsByKind = {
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
  const [shownDetail, setShownDetail] = useState<ShownDetail | null>(null);
  const [actionState, setActionState] = useState<ActionState>(idleActionState);
  useMainProcessEvents(event => {
    if (event.kind !== 'forgeDetail' || event.projectId !== project.id) return;
    setShownDetail(event.detail);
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
  const itemDetail = shownDetail?.item.kind === kind && shownDetail.item.number === number ? shownDetail : null;
  const detailResult = itemDetail?.result ?? null;
  const staleError = itemDetail?.refetchError ?? null;
  const loadedItem = detailResult?.ok ? detailResult.value : null;
  const performAction = async (action: DirectAction) => {
    const performedInDocument = shownDocument;
    setActionState({ performing: action, failed: null });
    let actionResult: ForgeResult<string>;
    try {
      actionResult = await window.workbench.performDirectAction(project.id, action);
    } catch (error) {
      if (performedInDocument?.isConnected)
        setActionState({
          performing: null,
          failed: { action, detail: localizeText(toErrorMessage(error)) },
        });
      return;
    }
    if (!performedInDocument?.isConnected) return;
    if (actionResult.ok) reportChanged(item);
    else if (actionResult.error.kind === 'notInstalled' || actionResult.error.kind === 'loggedOut')
      showForgeError(actionResult.error);
    else
      setActionState({
        performing: null,
        failed: { action, detail: actionResult.error.detail },
      });
  };
  const actions: Actions = {
    ...actionState,
    perform: action => void performAction(action),
    dismiss: () => setActionState(state => ({ ...state, failed: null })),
  };
  const openLinkInSidebar = (links: ForgeLinks) => (event: MouseEvent) => {
    const href = event.target instanceof Element ? event.target.closest('a')?.getAttribute('href') : undefined;
    const linkedItem = href ? findLinkedItem(href, links) : null;
    if (!linkedItem || (linkedItem.kind === kind && linkedItem.number === number)) return;
    event.preventDefault();
    open(linkedItem);
  };

  let detailDocument: ReactNode;
  if (!detailResult)
    detailDocument = (
      <p className="forge-empty" role="status">
        {t('loadingDetail', { number })}
      </p>
    );
  else if (!detailResult.ok)
    detailDocument = (
      <div className="forge-sidebar-state">
        <p role="alert">
          {t('detailLoadFailed', {
            number,
            reason: toNestedMessage(toForgeErrorMessage(detailResult.error, project.forge.cli)),
          })}
        </p>
        <button
          onClick={() => {
            setShownDetail(null);
            retry();
          }}
        >
          {t('retry')}
        </button>
      </div>
    );
  else if (isIssueDetail(detailResult.value))
    detailDocument = (
      <IssueDocument
        project={project}
        issue={detailResult.value}
        open={open}
        openLinkInSidebar={openLinkInSidebar(detailResult.value.links)}
        actions={actions}
        dispatch={buildIssueDispatch(detailResult.value)}
      />
    );
  else
    detailDocument = (
      <PullRequestDocument
        project={project}
        pullRequest={detailResult.value}
        open={open}
        openLinkInSidebar={openLinkInSidebar(detailResult.value.links)}
        actions={actions}
      />
    );
  return (
    <section className="forge-detail" aria-label={t(messageIdsByKind[kind].region)} onKeyDown={closeDetailByKey}>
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
        <span className="forge-detail-crumb">{t(messageIdsByKind[kind].crumb, { number })}</span>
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
      {staleError && (
        <StaleNotice detail={localizeText(toForgeErrorMessage(staleError, project.forge.cli))} retry={retry} />
      )}
      <div key={`${kind} ${number}`} className="forge-detail-scroll" ref={focusAndRecordDocument} tabIndex={-1}>
        {detailDocument}
      </div>
    </section>
  );
}
