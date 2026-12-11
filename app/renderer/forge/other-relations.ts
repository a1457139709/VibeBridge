import { type IssueDetail, type IssueReference, type RelatedIssue, ListState } from '../../shared/forge/forge';

interface RelatedIssues {
  issues: RelatedIssue[];
  unlisted: number;
}
export interface OtherRelations {
  prerequisites: (RelatedIssues & { unresolved: number; allResolved: boolean }) | null;
  unlocks: RelatedIssues | null;
}

export function presentOtherRelations(
  issue: Pick<IssueDetail, 'blockedBy' | 'blockedByTotal' | 'blocking' | 'blockingTotal'>,
  { siblings, blocking }: { siblings: Pick<IssueReference, 'url'>[] | null; blocking: boolean },
): OtherRelations {
  if (!blocking) return { prerequisites: null, unlocks: null };
  const listed = new Set(siblings?.map(sibling => sibling.url));
  const shown = (issues: RelatedIssue[], total: number): RelatedIssues | null => {
    const related = {
      issues: issues.filter(other => !listed.has(other.url)),
      unlisted: Math.max(0, total - issues.length),
    };
    return related.issues.length || related.unlisted ? related : null;
  };
  const prerequisites = shown(issue.blockedBy, issue.blockedByTotal);
  const unresolved = prerequisites?.issues.filter(prerequisite => prerequisite.state === ListState.open).length ?? 0;
  return {
    prerequisites: prerequisites && {
      ...prerequisites,
      unresolved,
      allResolved: !unresolved && !prerequisites.unlisted,
    },
    unlocks: shown(issue.blocking, issue.blockingTotal),
  };
}
