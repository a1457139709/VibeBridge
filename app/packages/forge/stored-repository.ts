import { z } from 'zod';
import { forgeIdSchema, type RepositoryReference } from '../../shared/forge/forge';

const filledSchema = z.string().min(1);

export const storedRepositorySchema = z.object({
  forge: forgeIdSchema,
  host: filledSchema,
  repository_id: filledSchema,
  path: filledSchema,
});

export const toRepositoryReference = (row: z.infer<typeof storedRepositorySchema>): RepositoryReference => ({
  forgeId: row.forge,
  host: row.host,
  id: row.repository_id,
  path: row.path,
});
