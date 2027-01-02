import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
import { Worker } from 'node:worker_threads';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  completionSchema,
  storageReplySchema,
  storedRowsSchema,
  type SqlParameter,
  type SqlStatement,
  type StorageMessage,
  type StorageRequest,
} from './lib/storage-protocol';

export type { PendingWrite } from './lib/pending-write';
export type { SqlStatement };

interface StoredColumn {
  table: string;
  column: string;
}

export interface StorageFormat {
  definition: string;
  droppedColumns?: StoredColumn[];
}

interface PendingRequest {
  resolveResult(result: unknown): void;
  reject(error: Error): void;
}

export class Database {
  private worker: Worker;
  private lastRequestId = 0;
  private pendingRequestsById = new Map<number, PendingRequest>();
  private failure?: Error;
  private constructor(readonly file: string) {
    this.worker = new Worker(join(__dirname, 'storage.cjs'), { workerData: { file } });
    const failPendingRequests = (error: Error) => {
      this.failure = error;
      for (const request of this.pendingRequestsById.values()) request.reject(error);
      this.pendingRequestsById.clear();
    };
    this.worker.on('message', (received: unknown) => {
      const parsedReply = storageReplySchema.safeParse(received);
      if (!parsedReply.success) {
        failPendingRequests(new Error(encodeMessage('storageReplyInvalid')));
        return;
      }
      const reply = parsedReply.data;
      const request = this.pendingRequestsById.get(reply.id);
      this.pendingRequestsById.delete(reply.id);
      if (reply.kind === 'error')
        request?.reject(new Error(encodeMessage('projectStorageFailed', { reason: toNestedMessage(reply.message) })));
      else request?.resolveResult(reply.result);
    });
    this.worker.on('error', failPendingRequests);
    this.worker.on('exit', () => failPendingRequests(new Error(encodeMessage('projectStorageClosed'))));
  }
  static async open(file: string, formats: StorageFormat[]) {
    await mkdir(dirname(file), { recursive: true });
    const database = new Database(file);
    try {
      for (const { definition, droppedColumns = [] } of formats) {
        await database.requestFromWorker({ operation: 'define', definition }, completionSchema);
        for (const column of droppedColumns) await database.dropColumnIfStored(column);
      }
    } catch (error) {
      await database.worker.terminate();
      throw error;
    }
    return database;
  }
  private async dropColumnIfStored({ table, column }: StoredColumn) {
    const matchingColumns = await this.read('SELECT 1 FROM pragma_table_info(?) WHERE name=?', [table, column]);
    if (matchingColumns.length)
      await this.write([{ sql: `ALTER TABLE "${table}" DROP COLUMN "${column}"`, parameters: [] }]);
  }
  private requestFromWorker<T>(request: StorageRequest, resultSchema: z.ZodType<T>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.lastRequestId;
      const resolveResult = (value: unknown) => {
        const parsedResult = resultSchema.safeParse(value);
        if (parsedResult.success) resolve(parsedResult.data);
        else reject(new Error(encodeMessage('storageReplyInvalid')));
      };
      this.pendingRequestsById.set(id, { resolveResult, reject });
      const message: StorageMessage = { id, request };
      this.worker.postMessage(message);
    });
  }
  read(sql: string, parameters: SqlParameter[] = []) {
    return this.requestFromWorker({ operation: 'read', statement: { sql, parameters } }, storedRowsSchema);
  }
  write(statements: SqlStatement[]) {
    return this.requestFromWorker({ operation: 'write', statements }, completionSchema);
  }
  async close() {
    try {
      await this.requestFromWorker({ operation: 'close' }, completionSchema);
    } finally {
      await this.worker.terminate();
    }
  }
}
