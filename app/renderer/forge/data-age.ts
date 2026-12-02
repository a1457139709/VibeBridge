export type DataAge = { kind: 'none' } | { kind: 'updating' } | { kind: 'fetched'; fetchedAt: string };

export function presentDataAge({ fetchedAt, loading }: { fetchedAt: string | null; loading: boolean }): DataAge {
  if (loading) return { kind: 'updating' };
  if (fetchedAt === null) return { kind: 'none' };
  return { kind: 'fetched', fetchedAt };
}
