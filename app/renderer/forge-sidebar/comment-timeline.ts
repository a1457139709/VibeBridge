import type { ForgeComment, IssueDetail } from '../../packages/forge/domain';

export const foldedCommentCount = 2;

export interface CommentTimeline {
  shownComments: ForgeComment[];
  hiddenCount: number;
  earlierOnForgeCount: number;
}

export function presentCommentTimeline(
  { comments, commentCount }: Pick<IssueDetail, 'comments' | 'commentCount'>,
  expanded: boolean,
): CommentTimeline {
  const hiddenCount = expanded ? 0 : Math.max(0, comments.length - foldedCommentCount);
  return {
    shownComments: comments.slice(hiddenCount),
    hiddenCount,
    earlierOnForgeCount: hiddenCount ? 0 : Math.max(0, commentCount - comments.length),
  };
}
