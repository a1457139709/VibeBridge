import { useLocalization } from './Localization';
import { useCallback, useRef, useState } from 'react';
import { Timeout } from './timer';

export type NoticeKind = 'success' | 'error';
export type ReportNotice = (message: string, kind?: NoticeKind) => void;
interface Notice {
  id: number;
  revision: number;
  message: string;
  kind: NoticeKind;
}

export function useNotices() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const sequence = useRef(0);
  const report: ReportNotice = useCallback((message, kind = 'error') => {
    const strippedMessage = message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    if (!strippedMessage) return;
    const revision = ++sequence.current;
    setNotices(previous =>
      previous.some(notice => notice.message === strippedMessage)
        ? previous.map(notice => (notice.message === strippedMessage ? { ...notice, kind, revision } : notice))
        : [...previous, { id: revision, revision, message: strippedMessage, kind }],
    );
  }, []);
  const dismiss = useCallback((id: number) => setNotices(previous => previous.filter(notice => notice.id !== id)), []);
  return { notices, report, dismiss };
}

function NoticeItem({ notice, dismiss }: { notice: Notice; dismiss(id: number): void }) {
  const { t, localizeText } = useLocalization();
  const [hovered, setHovered] = useState(false);
  return (
    <div
      className={`notice ${notice.kind}`}
      role={notice.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <Timeout
        key={notice.revision}
        delayMs={notice.kind === 'success' ? 2000 : 5000}
        paused={hovered}
        onTimeout={() => dismiss(notice.id)}
      />
      <span className="notice-icon" aria-hidden="true">
        {notice.kind === 'success' ? '✓' : '!'}
      </span>
      <span>{localizeText(notice.message)}</span>
      <button
        aria-label={t('dismissNotice')}
        onMouseDown={event => event.preventDefault()}
        onClick={() => dismiss(notice.id)}
      >
        ×
      </button>
    </div>
  );
}

export function Notices({ notices, dismiss }: Pick<ReturnType<typeof useNotices>, 'notices' | 'dismiss'>) {
  const { t } = useLocalization();
  return (
    <div className="notices" role="region" aria-label={t('notices')}>
      {notices.map(notice => (
        <NoticeItem key={notice.id} notice={notice} dismiss={dismiss} />
      ))}
    </div>
  );
}
