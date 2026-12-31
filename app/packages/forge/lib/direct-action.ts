import { z } from 'zod';
import { closeReasonSchema } from './issue';
import { itemNumberSchema } from './item';
import { mergeMethodSchema } from './pull-request';

export const directActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('closeIssue'), number: itemNumberSchema, reason: closeReasonSchema }),
  z.object({ kind: z.literal('reopenIssue'), number: itemNumberSchema }),
  z.object({ kind: z.literal('merge'), number: itemNumberSchema, method: mergeMethodSchema }),
  z.object({ kind: z.literal('closePullRequest'), number: itemNumberSchema }),
  z.object({ kind: z.literal('reopenPullRequest'), number: itemNumberSchema }),
]);
export type DirectAction = z.infer<typeof directActionSchema>;
