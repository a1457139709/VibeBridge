import { useId, type MouseEvent, type ReactNode } from 'react';
import { useLocalization } from '../common/Localization';
import type {
  Check,
  CheckOutcome,
  CheckState,
  ForgeCapabilities,
  PullRequestDetail,
  RepositoryReference,
  ReviewVerdict,
} from '../../packages/forge/domain';
import type { ProjectView } from '../../shared/model';
import { ActionFailure, PullRequestActions, ReopenPullRequestButton, type Actions } from './DirectActions';
import {
  IssueIcon,
  ItemReference,
  Label,
  MoreOnForge,
  Post,
  PullRequestIcon,
  PullRequestPill,
  formatWithElements,
} from './ForgeDisplay';
import { RelativeTime } from '../common/RelativeTime';
import { type DetailItem, DetailItemKind } from '../../packages/forge-sidebar/protocol';
import { measureCheckDuration, checkToneMarks, mergeStates, countUnlistedChecks } from './merge-requirements';
import type { Translate } from '../../shared/localization/localization';
import './pull-request-detail.css';

interface Props {
  project: ProjectView & { repository: RepositoryReference };
  pullRequest: PullRequestDetail;
  open(item: DetailItem): void;
  openLinkInSidebar(event: MouseEvent): void;
  actions: Actions;
}

const verdicts: Record<
  ReviewVerdict,
  { name: 'verdictApproved' | 'verdictChangesRequested' | 'verdictCommented' | 'verdictDismissed'; tone: string }
> = {
  approved: { name: 'verdictApproved', tone: 'open' },
  changesRequested: { name: 'verdictChangesRequested', tone: 'failed' },
  commented: { name: 'verdictCommented', tone: 'skipped' },
  dismissed: { name: 'verdictDismissed', tone: 'skipped' },
};

export function PullRequestDocument({ project, pullRequest, open, openLinkInSidebar, actions }: Props) {
  const { t } = useLocalization();
  const forge = project.forge.name;
  return (
    <div className="forge-doc" onClick={openLinkInSidebar}>
      <h2>
        {pullRequest.title} <span className="forge-row-number">#{pullRequest.number}</span>
      </h2>
      <div className="forge-doc-head">
        <PullRequestPill state={pullRequest.state} />
        <span className="forge-pull-branches">
          {formatWithElements(slots => t('wantsToMerge', slots), {
            author: <b>{pullRequest.author ?? t('deletedAccount')}</b>,
            head: <code className="forge-branch">{pullRequest.head}</code>,
            base: <code className="forge-branch">{pullRequest.base}</code>,
          })}
          {' · '}
          <RelativeTime iso={pullRequest.createdAt} />
        </span>
      </div>
      <div className="forge-doc-head">
        <a href={pullRequest.changesUrl} target="_blank" rel="noreferrer">
          {t('viewChanges', { forge })}
        </a>
        {pullRequest.labels.map(label => (
          <Label key={label.name} label={label} />
        ))}
      </div>
      {!!pullRequest.closingIssues.length && (
        <div className="forge-closes" role="group" aria-label={t('closesOnMerge')}>
          <span>{t('closesOnMerge')}</span>
          {pullRequest.closingIssues.map(issue => (
            <ItemReference
              key={issue.url}
              kind={DetailItemKind.issue}
              url={issue.url}
              links={pullRequest.links}
              open={open}
              className="forge-ref inline"
              hint={issue.title}
            >
              <IssueIcon issue={issue} size={12} decorative />
              <span className="forge-ellipsis">{issue.title}</span>
              <span className="forge-row-number">#{issue.number}</span>
            </ItemReference>
          ))}
        </div>
      )}
      <div className="forge-doc-main">
        <Post
          author={pullRequest.author}
          createdAt={pullRequest.createdAt}
          html={pullRequest.body}
          item={{ url: pullRequest.url, forge }}
        />
        {!!pullRequest.earlierEntryCount && (
          <a className="forge-earlier" href={pullRequest.url} target="_blank" rel="noreferrer">
            {t('earlierEntries', { count: pullRequest.earlierEntryCount, forge })}
          </a>
        )}
        {pullRequest.timeline.map((entry, index) => (
          <Post
            key={index}
            {...entry}
            item={{ url: pullRequest.url, forge }}
            verdict={
              entry.verdict && (
                <span className={`forge-checks forge-${verdicts[entry.verdict].tone}`}>
                  {t(verdicts[entry.verdict].name)}
                </span>
              )
            }
          />
        ))}
        <MergeArea pullRequest={pullRequest} capabilities={project.capabilities} forge={forge} actions={actions} />
      </div>
    </div>
  );
}

const outcomeNames = {
  queued: 'checkQueued',
  inProgress: 'checkInProgress',
  waiting: 'checkWaiting',
  pending: 'checkPending',
  requested: 'checkRequested',
  expected: 'checkExpected',
  completed: 'checkCompleted',
  success: 'checkSuccess',
  failure: 'checkFailure',
  error: 'checkError',
  cancelled: 'checkCancelled',
  timedOut: 'checkTimedOut',
  actionRequired: 'checkActionRequired',
  startupFailure: 'checkStartupFailure',
  neutral: 'checkNeutral',
  skipped: 'checkSkipped',
  stale: 'checkStale',
} as const satisfies Record<CheckOutcome, string>;

const formatCheckOutcome = (state: CheckState, t: Translate) =>
  state.outcome === 'unrecognized' ? state.rawState : t(outcomeNames[state.outcome]);

function formatCheckDuration(check: Check, t: Translate) {
  const duration = measureCheckDuration(check);
  if (!duration) return null;
  if (duration.unit === 'hours') return t('durationHours', duration);
  if (duration.unit === 'minutes') return t('durationMinutes', duration);
  return t('durationSeconds', duration);
}

function CheckItem({ check, requiredChecks }: { check: Check; requiredChecks: boolean }) {
  const { t } = useLocalization();
  const id = useId();
  const { mark, tone } = checkToneMarks[check.tone];
  const duration = formatCheckDuration(check, t);
  const required = requiredChecks && check.required;
  const describedBy = [
    required && `${id}-required`,
    `${id}-outcome`,
    duration && `${id}-duration`,
    check.description && `${id}-description`,
  ];
  return (
    <li
      className="forge-merge-check"
      aria-labelledby={`${id}-name`}
      aria-describedby={describedBy.filter(Boolean).join(' ')}
    >
      <span className={`forge-${tone}`}>{mark}</span>
      <span className="forge-check-text">
        <span className="forge-check-line">
          <span className="forge-ellipsis" id={`${id}-name`}>
            {check.workflow ? `${check.workflow} / ${check.name}` : check.name}
          </span>
          {required && (
            <span className="forge-required" id={`${id}-required`}>
              {t('requiredCheck')}
            </span>
          )}
          <span className="forge-spacer" />
          <span className={`forge-${tone}`} id={`${id}-outcome`}>
            {formatCheckOutcome(check, t)}
          </span>
          {duration && (
            <span className="forge-check-duration" id={`${id}-duration`}>
              {duration}
            </span>
          )}
          {check.url && (
            <a href={check.url} target="_blank" rel="noreferrer">
              {t('checkLog')}
            </a>
          )}
        </span>
        {check.description && (
          <span className="forge-ellipsis forge-check-description" id={`${id}-description`}>
            {check.description}
          </span>
        )}
      </span>
    </li>
  );
}

function MergeRow({
  mark,
  tone,
  name,
  text,
  children,
}: {
  mark: string;
  tone: string;
  name: string;
  text: string;
  children?: ReactNode;
}) {
  const id = useId();
  const head = (
    <>
      <span className={`forge-${tone}`}>{mark}</span>
      <b id={`${id}-name`}>{name}</b>
      <span id={`${id}-text`}>{text}</span>
    </>
  );
  return (
    <div
      className={children ? 'forge-merge-row column' : 'forge-merge-row'}
      role="group"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-text`}
    >
      {children ? (
        <>
          <div className="forge-merge-row-head">{head}</div>
          {children}
        </>
      ) : (
        head
      )}
    </div>
  );
}

function MergeArea({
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
  const endedStateId = useId();
  const label = t('mergeRequirements');
  if (pullRequest.state === 'merged' || pullRequest.state === 'closed')
    return (
      <section className="forge-merge" aria-label={label}>
        <div className="forge-merge-row" role="group" aria-labelledby={endedStateId}>
          <PullRequestIcon state={pullRequest.state} hint={false} />
          <span id={endedStateId}>{t(pullRequest.state === 'merged' ? 'stateMerged' : 'closedWithoutMerging')}</span>
          <span className="forge-spacer" />
          <ReopenPullRequestButton pullRequest={pullRequest} actions={actions} />
        </div>
        {actions.failed && (
          <div className="forge-merge-actions">
            <ActionFailure actions={actions} />
          </div>
        )}
      </section>
    );

  const review = {
    approved: { mark: '✓', tone: 'open', text: t('reviewApproved') },
    changesRequested: { mark: '✗', tone: 'failed', text: t('reviewChangesRequested') },
    reviewRequired: { mark: '●', tone: 'pending', text: t('reviewRequired') },
    none: { mark: '●', tone: 'skipped', text: t('reviewNotRequired') },
  }[pullRequest.reviewDecision ?? 'none'];
  const { checks, mergeState } = pullRequest;
  const checksHead = checks.state
    ? {
        ...checkToneMarks[checks.state.tone],
        text: t('checksState', {
          outcome: formatCheckOutcome(checks.state, t),
          counts: checks.counts.map(counted =>
            t('checkCount', { outcome: formatCheckOutcome(counted, t), count: counted.count }),
          ),
        }),
      }
    : { mark: '–', tone: 'skipped', text: t('checksNone') };
  const unlistedCheckCount = countUnlistedChecks(pullRequest);
  const mergeStateView = mergeState && mergeStates[mergeState];
  return (
    <section className="forge-merge" aria-label={label}>
      <MergeRow {...review} name={t('reviewRow')} />
      <MergeRow {...checksHead} name={t('checksRow')}>
        {!!checks.listedChecks.length && (
          <ul className="forge-merge-checks">
            {checks.listedChecks.map((check, index) => (
              <CheckItem key={index} check={check} requiredChecks={capabilities.requiredChecks} />
            ))}
          </ul>
        )}
        {!!unlistedCheckCount && (
          <MoreOnForge
            message="moreChecks"
            count={unlistedCheckCount}
            forge={forge}
            url={checks.url}
            className="forge-more-checks"
          />
        )}
      </MergeRow>
      {mergeStateView && (
        <MergeRow
          mark={mergeStateView.mark}
          tone={mergeStateView.tone}
          name={t('mergeStateRow')}
          text={mergeStateView.text({ t, base: pullRequest.base, forge })}
        />
      )}
      {pullRequest.state === 'draft' && (
        <MergeRow mark="●" tone="skipped" name={t('draftRow')} text={t('draftNote', { forge })} />
      )}
      <PullRequestActions pullRequest={pullRequest} capabilities={capabilities} forge={forge} actions={actions} />
    </section>
  );
}
