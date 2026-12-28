import { type IssueDetail, type IssueReference, type RelatedIssue, ListState } from '../../packages/forge/domain';

interface RelatedIssues {
  issues: RelatedIssue[];
  unlistedCount: number;
}
export interface OtherRelationRows {
  prerequisites: (RelatedIssues & { unresolvedCount: number; allResolved: boolean }) | null;
  followUps: RelatedIssues | null;
}

export function presentOtherRelationRows(
  issue: Pick<IssueDetail, 'prerequisites' | 'prerequisiteCount' | 'followUps' | 'followUpCount'>,
  { siblings, withPrerequisites }: { siblings: Pick<IssueReference, 'url'>[] | null; withPrerequisites: boolean },
): OtherRelationRows {
  if (!withPrerequisites) return { prerequisites: null, followUps: null };
  const listedUrls = new Set(siblings?.map(sibling => sibling.url));
  const findShownRelated = (issues: RelatedIssue[], total: number): RelatedIssues | null => {
    const related = {
      issues: issues.filter(other => !listedUrls.has(other.url)),
      unlistedCount: Math.max(0, total - issues.length),
    };
    return related.issues.length || related.unlistedCount ? related : null;
  };
  const prerequisites = findShownRelated(issue.prerequisites, issue.prerequisiteCount);
  const unresolvedCount =
    prerequisites?.issues.filter(prerequisite => prerequisite.state === ListState.open).length ?? 0;
  return {
    prerequisites: prerequisites && {
      ...prerequisites,
      unresolvedCount,
      allResolved: !unresolvedCount && !prerequisites.unlistedCount,
    },
    followUps: findShownRelated(issue.followUps, issue.followUpCount),
  };
}
