import { z } from 'zod';
import { buildReply, type RequestTable } from '../packages/kit/request-table';
import type { Snapshot } from '../snapshot';

export const unsplitRequests = {
  fetchSnapshot: { arguments: z.tuple([]), reply: buildReply<Snapshot>() },
  reportRendererReady: { arguments: z.tuple([]), reply: buildReply<void>() },
  quit: { arguments: z.tuple([]), reply: buildReply<void>() },
} satisfies RequestTable;
