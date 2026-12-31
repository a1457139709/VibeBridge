import { z } from 'zod';

export const forgeIdSchema = z.enum(['github']);
export type ForgeId = z.infer<typeof forgeIdSchema>;
export const ForgeId = forgeIdSchema.enum;
