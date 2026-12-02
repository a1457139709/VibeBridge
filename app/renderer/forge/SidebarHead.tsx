import { LinkIcon, SyncIcon } from '@primer/octicons-react';
import { useLocalization } from '../common/Localization';
import { useRedrawnEvery } from '../common/timer';
import { relativeTime } from './ForgeDisplay';
import type { DataAge } from './data-age';

const ageRedrawn = 60_000;

function FetchedAge({ fetchedAt, failed }: { fetchedAt: string; failed: boolean }) {
  const localization = useLocalization();
  useRedrawnEvery(ageRedrawn);
  const time = new Date(fetchedAt).toLocaleString(localization.language);
  return (
    <time
      className={`forge-data-age ${failed ? 'failed' : ''}`}
      dateTime={fetchedAt}
      data-hint={localization.t('dataFetchedAt', { time })}
    >
      {relativeTime(fetchedAt, localization)}
    </time>
  );
}

export function SidebarHead({
  title,
  refresh,
  loading = false,
  changeBinding,
  dataAge = { kind: 'none' },
}: {
  title: string;
  refresh?(): void;
  loading?: boolean;
  changeBinding?(): void;
  dataAge?: DataAge;
}) {
  const { t } = useLocalization();
  return (
    <header className="forge-sidebar-head">
      <span className="forge-sidebar-repository" role="heading" aria-level={2}>
        {title}
      </span>
      {dataAge.kind === 'updating' && (
        <span className="forge-data-age" role="status">
          {t('updatingData')}
        </span>
      )}
      {dataAge.kind === 'fetched' && <FetchedAge fetchedAt={dataAge.fetchedAt} failed={dataAge.failed} />}
      {changeBinding && (
        <button
          className="forge-head-action"
          aria-label={t('changeBinding')}
          data-hint={t('changeBinding')}
          onClick={changeBinding}
        >
          <LinkIcon size={14} />
        </button>
      )}
      <button
        className={`forge-head-action forge-refresh ${loading ? 'spinning' : ''}`}
        aria-label={t('refresh')}
        data-hint={t('refresh')}
        aria-busy={loading}
        disabled={loading || !refresh}
        onClick={refresh}
      >
        <SyncIcon size={14} />
      </button>
    </header>
  );
}
