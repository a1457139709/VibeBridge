import { useLocalization } from './Localization';

export function formatRelativeTime(iso: string, { t, language }: ReturnType<typeof useLocalization>) {
  const date = new Date(iso);
  const seconds = (Date.now() - date.getTime()) / 1000;
  if (seconds < 60) return t('justNow');
  if (seconds < 3600) return t('minutesAgo', { count: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('hoursAgo', { count: Math.floor(seconds / 3600) });
  if (seconds < 86400 * 30) return t('daysAgo', { count: Math.floor(seconds / 86400) });
  return date.toLocaleDateString(language);
}

export function RelativeTime({
  iso,
  className,
  formatHint = time => time,
}: {
  iso: string;
  className?: string | undefined;
  formatHint?(time: string): string;
}) {
  const localization = useLocalization();
  return (
    <time
      className={className}
      dateTime={iso}
      data-hint={formatHint(new Date(iso).toLocaleString(localization.language))}
    >
      {formatRelativeTime(iso, localization)}
    </time>
  );
}
