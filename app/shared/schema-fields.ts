import type { z } from 'zod';

export const catchWhenReading = <T extends z.ZodType>(reading: boolean, schema: T, fallback: z.output<T>) =>
  reading ? schema.catch(fallback) : schema;
