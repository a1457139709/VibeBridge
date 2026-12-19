import { z } from 'zod';

const sqlParameterSchema = z.union([z.null(), z.number(), z.string()]);
export type SqlParameter = z.infer<typeof sqlParameterSchema>;

const sqlStatementSchema = z.object({ sql: z.string(), parameters: z.array(sqlParameterSchema) });
export type SqlStatement = z.infer<typeof sqlStatementSchema>;

const storageRequestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('define'), definition: z.string() }),
  z.object({ operation: z.literal('read'), statement: sqlStatementSchema }),
  z.object({ operation: z.literal('write'), statements: z.array(sqlStatementSchema) }),
  z.object({ operation: z.literal('close') }),
]);
export type StorageRequest = z.infer<typeof storageRequestSchema>;

export const storageMessageSchema = z.object({ id: z.number(), request: storageRequestSchema });
export type StorageMessage = z.infer<typeof storageMessageSchema>;
export const storageMessageIdSchema = z.object({ id: z.number() });

export const storageWorkerDataSchema = z.object({ file: z.string() });

export const storedRowsSchema = z.array(z.record(z.string(), z.unknown()));
export type StoredRow = z.infer<typeof storedRowsSchema>[number];
export const completionSchema = z.void();

export const storageReplySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('result'), id: z.number(), result: z.unknown().optional() }),
  z.object({ kind: z.literal('error'), id: z.number(), message: z.string() }),
]);
export type StorageReply = z.infer<typeof storageReplySchema>;
