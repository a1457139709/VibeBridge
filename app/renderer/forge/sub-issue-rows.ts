import {
  type PrerequisiteReference,
  type RelatedPrerequisite,
  type SubIssue,
  ListState,
} from '../../packages/forge/contract';

export type SubIssueRelation = 'highlighted' | 'prerequisiteOfHighlighted' | 'followUpOfHighlighted' | 'unrelated';

export interface SubIssueRow {
  key: string;
  issue: SubIssue;
  relation: SubIssueRelation | null;
  openPrerequisites: RelatedPrerequisite[];
  unlistedOpenPrerequisites: number;
  dispatchable: boolean;
}

export const toSubIssueKey = (issue: Pick<PrerequisiteReference, 'path' | 'number'>) =>
  `${issue.path ?? ''}#${issue.number}`;

export function presentSubIssueRows(
  subIssues: SubIssue[],
  { highlighted, withPrerequisites }: { highlighted: string | null; withPrerequisites: boolean },
): SubIssueRow[] {
  const highlightedIssue = withPrerequisites
    ? subIssues.find(issue => toSubIssueKey(issue) === highlighted)
    : undefined;
  const highlightedPrerequisites = new Set(highlightedIssue?.prerequisites.map(toSubIssueKey));
  const relationOf = (issue: SubIssue, key: string): SubIssueRelation | null => {
    if (!highlightedIssue) return null;
    if (key === highlighted) return 'highlighted';
    if (highlightedPrerequisites.has(key)) return 'prerequisiteOfHighlighted';
    if (issue.prerequisites.some(prerequisite => toSubIssueKey(prerequisite) === highlighted))
      return 'followUpOfHighlighted';
    return 'unrelated';
  };
  return subIssues.map(issue => {
    const key = toSubIssueKey(issue);
    const openPrerequisites =
      withPrerequisites && issue.state === ListState.open
        ? issue.prerequisites.filter(prerequisite => prerequisite.state === ListState.open)
        : [];
    return {
      key,
      issue,
      relation: relationOf(issue, key),
      openPrerequisites,
      unlistedOpenPrerequisites: openPrerequisites.length ? issue.unlistedOpenPrerequisites : 0,
      dispatchable: issue.state === ListState.open && issue.path === null,
    };
  });
}
