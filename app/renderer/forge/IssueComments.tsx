import { useState } from 'react';
import { useLocalization } from '../../packages/localization/renderer';
import type { ForgeComment, IssueDetail } from '../../packages/forge/contract';
import { ForgeMarkdown, RelativeTime, useSanitizedForgeHtml } from '../../packages/forge/renderer';
import type { ItemOnForge } from '../../packages/forge/renderer';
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
  const { shown, hidden, earlierOnForge } = presentCommentTimeline(issue, expanded);
  if (!issue.comments.length && !earlierOnForge) return null;
  return (
    <section className="forge-comments" aria-label={t('issueComments')}>
      {!!earlierOnForge && (
        <a className="forge-earlier" href={issue.url} target="_blank" rel="noreferrer">
          {t('earlierEntries', { count: earlierOnForge, forge })}
        </a>
      )}
      {!!hidden && (
        <button className="forge-comments-earlier" onClick={() => setExpanded(true)}>
          {t('showEarlierComments', { count: hidden })}
        </button>
      )}
      {shown.map((comment, index) => (
        <Comment key={hidden + index} comment={comment} item={{ url: issue.url, forge }} />
      ))}
    </section>
  );
}

function Comment({ comment, item }: { comment: ForgeComment; item: ItemOnForge }) {
  const { t } = useLocalization();
  const sanitized = useSanitizedForgeHtml(comment.html, item);
  return (
    <article className="forge-comment">
      <header>
        <b>{comment.author ?? t('deletedAccount')}</b> <RelativeTime iso={comment.createdAt} />
      </header>
      <ForgeMarkdown sanitizedHtml={sanitized} />
    </article>
  );
}
