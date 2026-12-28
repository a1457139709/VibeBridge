import { useState } from 'react';
import { useLocalization } from '../common/Localization';
import type { ForgeComment, IssueDetail } from '../../packages/forge/domain';
import { ForgeMarkdown, useSanitizedForgeHtml } from './ForgeDisplay';
import { RelativeTime } from '../common/RelativeTime';
import type { ItemOnForge } from './forge-html';
import { presentCommentTimeline } from './comment-timeline';

export function IssueComments({
  issue,
  forge,
}: {
  issue: Pick<IssueDetail, 'comments' | 'commentCount' | 'url'>;
  forge: string;
}) {
  const { t } = useLocalization();
  const [expanded, setExpanded] = useState(false);
  const { shownComments, hiddenCount, earlierOnForgeCount } = presentCommentTimeline(issue, expanded);
  if (!issue.comments.length && !earlierOnForgeCount) return null;
  return (
    <section className="forge-comments" aria-label={t('issueComments')}>
      {!!earlierOnForgeCount && (
        <a className="forge-earlier" href={issue.url} target="_blank" rel="noreferrer">
          {t('earlierEntries', { count: earlierOnForgeCount, forge })}
        </a>
      )}
      {!!hiddenCount && (
        <button className="forge-comments-earlier" onClick={() => setExpanded(true)}>
          {t('showEarlierComments', { count: hiddenCount })}
        </button>
      )}
      {shownComments.map((comment, index) => (
        <Comment key={hiddenCount + index} comment={comment} item={{ url: issue.url, forge }} />
      ))}
    </section>
  );
}

function Comment({ comment, item }: { comment: ForgeComment; item: ItemOnForge }) {
  const { t } = useLocalization();
  const sanitizedHtml = useSanitizedForgeHtml(comment.html, item);
  return (
    <article className="forge-comment">
      <header>
        <b>{comment.author ?? t('deletedAccount')}</b> <RelativeTime iso={comment.createdAt} />
      </header>
      <ForgeMarkdown sanitizedHtml={sanitizedHtml} />
    </article>
  );
}
