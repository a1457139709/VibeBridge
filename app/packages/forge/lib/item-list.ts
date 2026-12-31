import { z } from 'zod';
import type { ForgeLabel } from './item';

export const listStateSchema = z.enum(['open', 'closed']);
export type ListState = z.infer<typeof listStateSchema>;
export const ListState = listStateSchema.enum;
export type ListCounts = Record<ListState, number>;

export const listQuerySchema = z.object({
  filter: z.object({ search: z.string(), state: listStateSchema, labels: z.array(z.string()) }),
  cursor: z.string().nullable(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
export type ListFilter = ListQuery['filter'];
export const isSameFilter = (a: ListFilter, b: ListFilter) =>
  a.search === b.search && a.state === b.state && a.labels.join('\n') === b.labels.join('\n');

export interface ListPage<Item> {
  items: Item[];
  nextCursor: string | null;
  labels: ForgeLabel[];
  counts: ListCounts;
}
