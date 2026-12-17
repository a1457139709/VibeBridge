import {
  type PrerequisiteReference,
  type RelatedPrerequisite,
  type SubIssue,
  ListState,
} from '../../shared/forge/forge';

export type SubIssueRelation = 'highlighted' | 'blocksHighlighted' | 'blockedByHighlighted' | 'unrelated';

export interface SubIssueRow {
  key: string;
  issue: SubIssue;
  relation: SubIssueRelation | null;
  openPrerequisites: RelatedPrerequisite[];
  unlistedOpenPrerequisites: number;
  dispatchable: boolean;
}

export const subIssueKey = (issue: Pick<PrerequisiteReference, 'path' | 'number'>) =>
  `${issue.path ?? ''}#${issue.number}`;

export function presentSubIssueRows(
  subIssues: SubIssue[],
  { highlighted, blocking }: { highlighted: string | null; blocking: boolean },
): SubIssueRow[] {
  const highlightedIssue = blocking ? subIssues.find(issue => subIssueKey(issue) === highlighted) : undefined;
  const highlightedPrerequisites = new Set(highlightedIssue?.prerequisites.map(subIssueKey));
  const relationOf = (issue: SubIssue, key: string): SubIssueRelation | null => {
    if (!highlightedIssue) return null;
    if (key === highlighted) return 'highlighted';
    if (highlightedPrerequisites.has(key)) return 'blocksHighlighted';
    if (issue.prerequisites.some(prerequisite => subIssueKey(prerequisite) === highlighted))
      return 'blockedByHighlighted';
    return 'unrelated';
  };
  return subIssues.map(issue => {
    const key = subIssueKey(issue);
    const openPrerequisites =
      blocking && issue.state === ListState.open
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
