import { useId, useState } from 'react';
import { useLocalization } from '../common/Localization';
import { usePopover } from '../common/popover';
import './direct-actions.css';
import { formatMergeBlockedReasons, chooseMergeMethod } from './merge-requirements';
import {
  CloseReason,
  type DirectAction,
  type ForgeCapabilities,
  type IssueDetail,
  type MergeMethod,
  type PullRequestDetail,
  ListState,
} from '../../packages/forge/domain';

export interface ActionState {
  performing: DirectAction | null;
  failed: { action: DirectAction; detail: string } | null;
}
export const idleActionState: ActionState = { performing: null, failed: null };
export interface Actions extends ActionState {
  perform(action: DirectAction): void;
  dismiss(): void;
}

const methodNames = {
  merge: { name: 'mergeMethodMerge', confirm: 'confirmMergeMerge' },
  squash: { name: 'mergeMethodSquash', confirm: 'confirmMergeSquash' },
  rebase: { name: 'mergeMethodRebase', confirm: 'confirmMergeRebase' },
} as const;
const toActionNameMessage = (action: DirectAction) =>
  (
    {
      closeIssue:
        action.kind === 'closeIssue' && action.reason === CloseReason.notPlanned
          ? 'closeAsNotPlanned'
          : 'closeAsCompleted',
      reopenIssue: 'reopenIssue',
      merge: action.kind === 'merge' ? methodNames[action.method].name : 'mergeButton',
      closePullRequest: 'closePullRequest',
      reopenPullRequest: 'reopenPullRequest',
    } as const
  )[action.kind];

export function ActionFailure({ actions }: { actions: Actions }) {
  const { t } = useLocalization();
  const failureId = useId();
  const { failed } = actions;
  if (!failed) return null;
  const { action } = failed;
  return (
    <div className="forge-action-error" role="alert">
      <span id={failureId}>{t('actionFailed', { action: t(toActionNameMessage(action)), reason: failed.detail })}</span>
      <button className="forge-text-button" onClick={() => actions.perform(action)} aria-describedby={failureId}>
        {t('retry')}
      </button>
      <button
        className="forge-text-button"
        aria-label={t('dismissFailure')}
        data-hint={t('dismissFailure')}
        onClick={actions.dismiss}
      >
        ×
      </button>
    </div>
  );
}

export function IssueActions({ issue, actions }: { issue: IssueDetail; actions: Actions }) {
  const { t } = useLocalization();
  const { open: menuOpen, setOpen: setMenuOpen, root: menuRoot } = usePopover<HTMLSpanElement>();
  if (!issue.canWrite) return null;
  const busy = actions.performing !== null;
  const closeIssue = (reason: CloseReason) => {
    setMenuOpen(false);
    actions.perform({ kind: 'closeIssue', number: issue.number, reason });
  };
  return (
    <div className="forge-issue-actions">
      {issue.state === ListState.closed ? (
        <button
          className="forge-btn"
          disabled={busy}
          onClick={() => actions.perform({ kind: 'reopenIssue', number: issue.number })}
        >
          {busy ? t('actionWorking') : t('reopenIssue')}
        </button>
      ) : (
        <span className="forge-split" ref={menuRoot}>
          <button className="forge-split-main" disabled={busy} onClick={() => closeIssue(CloseReason.completed)}>
            {busy ? t('actionWorking') : t('closeIssue')}
          </button>
          <button
            className="forge-split-more"
            disabled={busy}
            aria-label={t('moreCloseOptions')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(open => !open)}
          >
            ▾
          </button>
          {menuOpen && (
            <div className="forge-popover forge-close-menu" role="menu" aria-label={t('moreCloseOptions')}>
              <button role="menuitem" onClick={() => closeIssue(CloseReason.completed)}>
                {t('closeAsCompleted')}
              </button>
              <button role="menuitem" onClick={() => closeIssue(CloseReason.notPlanned)}>
                {t('closeAsNotPlanned')}
              </button>
            </div>
          )}
        </span>
      )}
      <ActionFailure actions={actions} />
    </div>
  );
}

export function ReopenPullRequestButton({
  pullRequest,
  actions,
}: {
  pullRequest: PullRequestDetail;
  actions: Actions;
}) {
  const { t } = useLocalization();
  if (!pullRequest.canWrite || pullRequest.state !== 'closed') return null;
  return (
    <button
      className="forge-btn"
      disabled={actions.performing !== null}
      onClick={() => actions.perform({ kind: 'reopenPullRequest', number: pullRequest.number })}
    >
      {actions.performing ? t('actionWorking') : t('reopenPullRequest')}
    </button>
  );
}

export function PullRequestActions({
  pullRequest,
  capabilities,
  forge,
  actions,
}: {
  pullRequest: PullRequestDetail;
  capabilities: ForgeCapabilities;
  forge: string;
  actions: Actions;
}) {
  const { t } = useLocalization();
  const { open: menuOpen, setOpen: setMenuOpen, root: menuRoot } = usePopover<HTMLSpanElement>();
  const [confirming, setConfirming] = useState(false);
  const [chosenMethod, setChosenMethod] = useState(pullRequest.mergeOptions.defaultMethod);
  const mergeNoteId = useId();
  if (!pullRequest.canWrite) return null;
  const busy = actions.performing !== null;
  const { methods, method, hasChoice } = chooseMergeMethod(pullRequest, capabilities, chosenMethod);
  const reasons = formatMergeBlockedReasons(pullRequest, forge, t);
  const blocked = !!reasons.length || !method;
  const chooseMethod = (next: MergeMethod) => {
    setChosenMethod(next);
    setConfirming(false);
    setMenuOpen(false);
  };
  const confirmOrMerge = () => {
    if (!method) return;
    if (!confirming) return setConfirming(true);
    setConfirming(false);
    actions.perform({ kind: 'merge', number: pullRequest.number, method });
  };
  let mainLabel = t('mergeButton');
  if (actions.performing?.kind === 'merge') mainLabel = t('merging');
  else if (method && confirming) mainLabel = t(methodNames[method].confirm);
  else if (method) mainLabel = t(methodNames[method].name);
  return (
    <div className="forge-merge-actions">
      <div className="forge-merge-buttons">
        {capabilities.mergeQueue && pullRequest.mergeOptions.queueEnabled ? (
          <span className="forge-merge-why">
            <button className="forge-btn" disabled aria-describedby={mergeNoteId}>
              {t('mergeButton')}
            </button>
            <span id={mergeNoteId}>{t('mergeQueueNote')}</span>
            <a href={pullRequest.url} target="_blank" rel="noreferrer">
              {t('openOnForge', { forge })}
            </a>
          </span>
        ) : (
          <span className="forge-merge-why">
            <span className={`forge-split ${blocked ? 'weak' : ''}`} ref={menuRoot}>
              <button
                className="forge-split-main"
                disabled={blocked || busy}
                onClick={confirmOrMerge}
                aria-describedby={reasons.length ? mergeNoteId : undefined}
              >
                {mainLabel}
              </button>
              {hasChoice && (
                <button
                  className="forge-split-more"
                  disabled={blocked || busy}
                  aria-label={t('chooseMergeMethod')}
                  aria-describedby={reasons.length ? mergeNoteId : undefined}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(open => !open)}
                >
                  ▾
                </button>
              )}
              {menuOpen && (
                <div className="forge-popover forge-method-menu" role="menu" aria-label={t('chooseMergeMethod')}>
                  {methods.map(item => (
                    <button
                      key={item}
                      role="menuitemradio"
                      aria-checked={item === method}
                      onClick={() => chooseMethod(item)}
                    >
                      {t(methodNames[item].name)}
                    </button>
                  ))}
                </div>
              )}
            </span>
            {!!reasons.length && (
              <span className="forge-muted" id={mergeNoteId}>
                {t('cannotMerge', { reasons })}
              </span>
            )}
          </span>
        )}
        <span className="forge-spacer" />
        <button
          className="forge-btn"
          disabled={busy}
          onClick={() => actions.perform({ kind: 'closePullRequest', number: pullRequest.number })}
        >
          {actions.performing?.kind === 'closePullRequest' ? t('actionWorking') : t('closePullRequest')}
        </button>
      </div>
      <ActionFailure actions={actions} />
    </div>
  );
}
