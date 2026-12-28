import { useId, type ReactNode } from 'react';
import { useLocalization } from '../common/Localization';
import type { IssueDetail, RelatedIssue, SubIssue } from '../../packages/forge/domain';
import { type DetailItem, DetailItemKind } from '../../packages/forge-sidebar/protocol';
import { IssueIcon, ItemReference, MoreOnForge, PullRequestChecksMark, PullRequestIcon } from './ForgeDisplay';
import { presentOtherRelationRows } from './other-relations';
import './other-relations.css';

export type RelationRowName = 'prerequisites' | 'followUps' | 'pullRequestAbbreviation';

export function OtherRelations({
  issue,
  siblings,
  withPrerequisites,
  forge,
  open,
}: {
  issue: IssueDetail;
  siblings: SubIssue[] | null;
  withPrerequisites: boolean;
  forge: string;
  open(item: DetailItem): void;
}) {
  const { t } = useLocalization();
  const { prerequisites, followUps } = presentOtherRelationRows(issue, { siblings, withPrerequisites });
  const formatPrerequisitesNote = ({
    unresolvedCount,
    allResolved,
  }: {
    unresolvedCount: number;
    allResolved: boolean;
  }) => {
    if (unresolvedCount) return t('unresolvedPrerequisites', { count: unresolvedCount });
    return allResolved ? t('prerequisitesResolved') : undefined;
  };
  const renderChips = ({ issues, unlistedCount }: { issues: RelatedIssue[]; unlistedCount: number }) => (
    <>
      {issues.map(related => (
        <IssueChip key={related.url} related={related} issue={issue} open={open} />
      ))}
      {unlistedCount > 0 && <MoreOnForge message="moreRelations" count={unlistedCount} forge={forge} url={issue.url} />}
    </>
  );
  return (
    <section className="forge-box forge-other-relations" aria-label={t('otherRelations')}>
      {prerequisites && (
        <RelationRow name="prerequisites" note={formatPrerequisitesNote(prerequisites)}>
          {renderChips(prerequisites)}
        </RelationRow>
      )}
      {followUps && <RelationRow name="followUps">{renderChips(followUps)}</RelationRow>}
      <RelationRow
        name="pullRequestAbbreviation"
        note={issue.closingPullRequests.length ? undefined : t('noPullRequests')}
      >
        {issue.closingPullRequests.map(pullRequest => (
          <ItemReference
            key={pullRequest.url}
            kind={DetailItemKind.pullRequest}
            url={pullRequest.url}
            links={issue.links}
            open={open}
            className={`forge-pull-chip ${pullRequest.state}`}
            hint={pullRequest.title}
            label={`#${pullRequest.number} ${pullRequest.title}`}
          >
            <PullRequestIcon state={pullRequest.state} size={11} hint={false} />#{pullRequest.number}
            <PullRequestChecksMark state={pullRequest.state} checks={pullRequest.checks} />
          </ItemReference>
        ))}
      </RelationRow>
    </section>
  );
}

function IssueChip({
  related,
  issue,
  open,
}: {
  related: RelatedIssue;
  issue: IssueDetail;
  open(item: DetailItem): void;
}) {
  const { t } = useLocalization();
  const reference = `${related.path ?? ''}#${related.number} ${related.title}`;
  return (
    <ItemReference
      kind={DetailItemKind.issue}
      url={related.url}
      links={issue.links}
      open={open}
      className={`forge-relation-chip ${related.state}${related.path === null ? '' : ' outside'}`}
      hint={related.path === null ? reference : `${reference}\n${t('opensInBrowser')}`}
      label={reference}
    >
      <IssueIcon issue={related} size={11} decorative />
      {related.path?.split('/').at(-1)}#{related.number}
    </ItemReference>
  );
}

function RelationRow({
  name,
  note,
  children,
}: {
  name: RelationRowName;
  note?: string | undefined;
  children: ReactNode;
}) {
  const { t } = useLocalization();
  const id = useId();
  return (
    <div
      className="forge-relation-row"
      role="group"
      aria-labelledby={`${id}-name`}
      aria-describedby={note ? `${id}-note` : undefined}
    >
      <span id={`${id}-name`} className="forge-relation-name">
        {t(name)}
      </span>
      <span className="forge-relation-chips">
        {children}
        {note && (
          <span id={`${id}-note`} className="forge-relation-note">
            {note}
          </span>
        )}
      </span>
    </div>
  );
}
