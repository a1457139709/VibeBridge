import { isSameFilter, type ListFilter } from '../../packages/forge/contract';

export type DataAge = { kind: 'none' } | { kind: 'updating' } | { kind: 'fetched'; fetchedAt: string; failed: boolean };

export function presentDataAge({
  loaded,
  filter,
  loading,
  failed,
}: {
  loaded: { fetchedAt: string; filter: ListFilter } | null;
  filter: ListFilter;
  loading: boolean;
  failed: boolean;
}): DataAge {
  if (loaded === null) return { kind: 'none' };
  if (loading) return { kind: 'updating' };
  if (!isSameFilter(loaded.filter, filter)) return { kind: 'none' };
  return { kind: 'fetched', fetchedAt: loaded.fetchedAt, failed };
}
