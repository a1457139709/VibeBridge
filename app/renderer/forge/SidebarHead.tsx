import { LinkIcon, SyncIcon } from '@primer/octicons-react';
import { useLocalization } from '../../packages/localization/renderer';
import { useRedrawEvery } from '../../packages/ui/timer';
import { RelativeTime } from '../../packages/forge/renderer';
import type { DataAge } from './data-age';

const ageRedrawInterval = 60_000;

function FetchedAge({ fetchedAt, failed }: { fetchedAt: string; failed: boolean }) {
  const { t } = useLocalization();
  useRedrawEvery(ageRedrawInterval);
  return (
    <RelativeTime
      iso={fetchedAt}
      className={`forge-data-age ${failed ? 'failed' : ''}`}
      describe={time => t('dataFetchedAt', { time })}
    />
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
