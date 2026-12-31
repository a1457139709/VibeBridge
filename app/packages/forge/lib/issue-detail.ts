import type { IssueState, IssueSummary, PrerequisiteReference, IssueReference } from './issue';
import type { ForgeLinks, ForgeComment } from './item';
import type { PullRequestReference } from './pull-request';

export interface RelatedPrerequisite extends PrerequisiteReference {
  state: IssueState;
}
export interface RelatedIssue extends IssueReference {
  path: string | null;
}
export interface SubIssue extends RelatedIssue {
  prerequisites: RelatedPrerequisite[];
  unlistedOpenPrerequisiteCount: number;
}
export interface SubIssueProgress {
  closed: number;
  total: number;
}
export interface IssueDetail extends Omit<IssueSummary, 'openPrerequisites' | 'unlistedOpenPrerequisiteCount'> {
  url: string;
  author: string | null;
  assignees: string[];
  body: string;
  comments: ForgeComment[];
  commentCount: number;
  parent: (IssueReference & { progress: SubIssueProgress; subIssues: SubIssue[] }) | null;
  subIssues: SubIssue[];
  subIssueProgress: SubIssueProgress;
  prerequisites: RelatedIssue[];
  prerequisiteCount: number;
  followUps: RelatedIssue[];
  followUpCount: number;
  closingPullRequests: PullRequestReference[];
  links: ForgeLinks;
  canWrite: boolean;
}
