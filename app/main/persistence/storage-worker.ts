import { encodeMessage } from '../../packages/localization/messages';
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import {
  storageMessageIdSchema,
  storageMessageSchema,
  storageWorkerDataSchema,
  type SqlStatement,
  type StorageReply,
  type StorageRequest,
  type StoredRow,
} from './storage-protocol';
import { toErrorMessage } from '../../packages/kit/caught-error';

const { file } = storageWorkerDataSchema.parse(workerData);
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

function writeInTransaction(statements: SqlStatement[]) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { sql, parameters } of statements) db.prepare(sql).run(...parameters);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function performStorageRequest(request: StorageRequest): StoredRow[] | void {
  switch (request.operation) {
    case 'define':
      return db.exec(request.definition);
    case 'read':
      return db.prepare(request.statement.sql).all(...request.statement.parameters);
    case 'write':
      return writeInTransaction(request.statements);
    case 'close':
      return db.close();
  }
}

const port = parentPort;
if (!port) throw new Error("The storage worker runs only as the Database's worker thread");
const reply = (message: StorageReply) => port.postMessage(message);
port.on('message', (received: unknown) => {
  const sent = storageMessageSchema.safeParse(received);
  if (!sent.success) {
    const unread = storageMessageIdSchema.safeParse(received);
    if (unread.success) reply({ kind: 'error', id: unread.data.id, message: encodeMessage('storageRequestInvalid') });
    return;
  }
  const { id, request } = sent.data;
  try {
    reply({ kind: 'result', id, result: performStorageRequest(request) });
  } catch (error) {
    reply({ kind: 'error', id, message: toErrorMessage(error) });
  }
});
