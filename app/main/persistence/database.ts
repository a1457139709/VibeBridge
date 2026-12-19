import { encodeMessage, toNestedMessage } from '../../packages/localization/messages';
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
  type StoredRow,
} from './storage-protocol';

export type { SqlParameter, SqlStatement, StoredRow };

export interface StoredColumn {
  table: string;
  column: string;
}

export interface StorageFormat {
  definition: string;
  droppedColumns?: StoredColumn[];
}

export interface StoredProject {
  id: string;
  name: string;
}

export interface RowSource {
  database: Pick<Database, 'file'>;
  table: string;
  project: StoredProject;
}

export function createProjectDataError(file: string, project: StoredProject, field: string) {
  return new Error(encodeMessage('projectDataInvalid', { file, field, id: project.id, name: project.name }));
}

export function parseStoredRow<Row>(
  schema: z.ZodType<Row>,
  stored: StoredRow,
  { database, table, project }: RowSource,
) {
  const row = schema.safeParse(stored);
  if (!row.success)
    throw createProjectDataError(database.file, project, `${table}.${String(row.error.issues[0]?.path[0])}`);
  return row.data;
}

interface PendingRequest {
  resolveResult(result: unknown): void;
  reject(error: Error): void;
}

export class Database {
  private worker: Worker;
  private sequence = 0;
  private pending = new Map<number, PendingRequest>();
  private failure?: Error;
  private constructor(readonly file: string) {
    this.worker = new Worker(join(__dirname, 'storage.cjs'), { workerData: { file } });
    const failed = (error: Error) => {
      this.failure = error;
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
    };
    this.worker.on('message', (received: unknown) => {
      const reply = storageReplySchema.safeParse(received);
      if (!reply.success) {
        failed(new Error(encodeMessage('storageReplyInvalid')));
        return;
      }
      const { data } = reply;
      const request = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.kind === 'error')
        request?.reject(new Error(encodeMessage('projectStorageFailed', { reason: toNestedMessage(data.message) })));
      else request?.resolveResult(data.result);
    });
    this.worker.on('error', failed);
    this.worker.on('exit', () => failed(new Error(encodeMessage('projectStorageClosed'))));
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
    const stored = await this.read('SELECT 1 FROM pragma_table_info(?) WHERE name=?', [table, column]);
    if (stored.length) await this.write([{ sql: `ALTER TABLE "${table}" DROP COLUMN "${column}"`, parameters: [] }]);
  }
  private requestFromWorker<T>(request: StorageRequest, result: z.ZodType<T>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const resolveResult = (value: unknown) => {
        const parsed = result.safeParse(value);
        if (parsed.success) resolve(parsed.data);
        else reject(new Error(encodeMessage('storageReplyInvalid')));
      };
      this.pending.set(id, { resolveResult, reject });
      const sent: StorageMessage = { id, request };
      this.worker.postMessage(sent);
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
