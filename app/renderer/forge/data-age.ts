export type DataAge = { kind: 'none' } | { kind: 'updating' } | { kind: 'fetched'; fetchedAt: string; failed: boolean };

export function presentDataAge({
  fetchedAt,
  loading,
  failed,
}: {
  fetchedAt: string | null;
  loading: boolean;
  failed: boolean;
}): DataAge {
  if (loading) return { kind: 'updating' };
  if (fetchedAt === null) return { kind: 'none' };
  return { kind: 'fetched', fetchedAt, failed };
}
