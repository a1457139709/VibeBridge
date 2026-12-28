import {
  type PrerequisiteReference,
  type RelatedPrerequisite,
  type SubIssue,
  ListState,
} from '../../packages/forge/domain';

export type SubIssueRelation = 'highlighted' | 'prerequisiteOfHighlighted' | 'followUpOfHighlighted' | 'unrelated';

export interface SubIssueRow {
  key: string;
  issue: SubIssue;
  relation: SubIssueRelation | null;
  openPrerequisites: RelatedPrerequisite[];
  unlistedOpenPrerequisiteCount: number;
  dispatchable: boolean;
}

export const toSubIssueKey = (issue: Pick<PrerequisiteReference, 'path' | 'number'>) =>
  `${issue.path ?? ''}#${issue.number}`;

export function presentSubIssueRows(
  subIssues: SubIssue[],
  { highlightedKey, withPrerequisites }: { highlightedKey: string | null; withPrerequisites: boolean },
): SubIssueRow[] {
  const highlightedIssue = withPrerequisites
    ? subIssues.find(issue => toSubIssueKey(issue) === highlightedKey)
    : undefined;
  const highlightedPrerequisites = new Set(highlightedIssue?.prerequisites.map(toSubIssueKey));
  const classifyRelation = (issue: SubIssue, key: string): SubIssueRelation | null => {
    if (!highlightedIssue) return null;
    if (key === highlightedKey) return 'highlighted';
    if (highlightedPrerequisites.has(key)) return 'prerequisiteOfHighlighted';
    if (issue.prerequisites.some(prerequisite => toSubIssueKey(prerequisite) === highlightedKey))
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
      relation: classifyRelation(issue, key),
      openPrerequisites,
      unlistedOpenPrerequisiteCount: openPrerequisites.length ? issue.unlistedOpenPrerequisiteCount : 0,
      dispatchable: issue.state === ListState.open && issue.path === null,
    };
  });
}
