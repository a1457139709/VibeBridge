import { encodeMessage } from '#packages/localization/messages';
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
import { toErrorMessage } from '#shared/caught-error';

const { file } = storageWorkerDataSchema.parse(workerData);
const database = new DatabaseSync(file);
database.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

function writeInTransaction(statements: SqlStatement[]) {
  database.exec('BEGIN IMMEDIATE');
  try {
    for (const { sql, parameters } of statements) database.prepare(sql).run(...parameters);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function performStorageRequest(request: StorageRequest): StoredRow[] | void {
  switch (request.operation) {
    case 'define':
      return database.exec(request.definition);
    case 'read':
      return database.prepare(request.statement.sql).all(...request.statement.parameters);
    case 'write':
      return writeInTransaction(request.statements);
    case 'close':
      return database.close();
  }
}

const port = parentPort;
if (!port) throw new Error("The storage worker runs only as the Database's worker thread");
const postReply = (message: StorageReply) => port.postMessage(message);
port.on('message', (received: unknown) => {
  const parsedMessage = storageMessageSchema.safeParse(received);
  if (!parsedMessage.success) {
    const parsedMessageId = storageMessageIdSchema.safeParse(received);
    if (parsedMessageId.success)
      postReply({ kind: 'error', id: parsedMessageId.data.id, message: encodeMessage('storageRequestInvalid') });
    return;
  }
  const { id, request } = parsedMessage.data;
  try {
    postReply({ kind: 'result', id, result: performStorageRequest(request) });
  } catch (error) {
    postReply({ kind: 'error', id, message: toErrorMessage(error) });
  }
});
