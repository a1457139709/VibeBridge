import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { requireValue } from '../../kit/require-value';
import { Database, parseStoredRow, type StorageFormat } from '../main';

const notesFormat: StorageFormat = {
  definition: 'CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, body TEXT NOT NULL, draft TEXT);',
};
const project = { id: 'project-1', name: 'Notes' };

async function openNotes(context: TestContext, formats: StorageFormat[] = [notesFormat]) {
  await mkdir('work', { recursive: true });
  const directory = await mkdtemp(resolve('work', 'persistence-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'stored', 'projects.sqlite');
  return { database: await Database.open(file, formats), file };
}

test('rows written in one call are read back after the database is opened again', async context => {
  const { database, file } = await openNotes(context);
  await database.write([
    {
      sql: 'INSERT INTO notes (id, body) VALUES (?, ?)',
      parameters: ['a', 'first'],
    },
    {
      sql: 'INSERT INTO notes (id, body) VALUES (?, ?)',
      parameters: ['b', 'second'],
    },
  ]);
  await database.close();
  const reopened = await Database.open(file, [notesFormat]);
  context.after(() => reopened.close());
  assert.deepEqual(await reopened.read('SELECT id, body FROM notes ORDER BY id'), [
    { id: 'a', body: 'first' },
    { id: 'b', body: 'second' },
  ]);
});

test('a write whose statement fails keeps none of its statements and reports the storage failure', async context => {
  const { database } = await openNotes(context);
  context.after(() => database.close());
  await assert.rejects(
    database.write([
      {
        sql: 'INSERT INTO notes (id, body) VALUES (?, ?)',
        parameters: ['a', 'kept only if all succeed'],
      },
      {
        sql: 'INSERT INTO notes (id, body) VALUES (?, ?)',
        parameters: ['b', null],
      },
    ]),
    /projectStorageFailed/,
  );
  assert.deepEqual(await database.read('SELECT id FROM notes'), []);
});

test('a dropped column is removed when stored and skipped when already gone', async context => {
  const { database, file } = await openNotes(context);
  await database.write([
    {
      sql: "INSERT INTO notes (id, body, draft) VALUES ('a', 'kept', 'gone')",
      parameters: [],
    },
  ]);
  await database.close();
  const withoutDraft = [{ ...notesFormat, droppedColumns: [{ table: 'notes', column: 'draft' }] }];
  const migrated = await Database.open(file, withoutDraft);
  await migrated.close();
  const reopened = await Database.open(file, withoutDraft);
  context.after(() => reopened.close());
  assert.deepEqual(await reopened.read('SELECT * FROM notes'), [{ id: 'a', body: 'kept' }]);
});

test('a stored row that does not match its schema names the file, table and field', async context => {
  const { database } = await openNotes(context);
  context.after(() => database.close());
  await database.write([
    {
      sql: "INSERT INTO notes (id, body) VALUES ('a', 'text')",
      parameters: [],
    },
  ]);
  const stored = requireValue((await database.read('SELECT id, body FROM notes'))[0], 'stored note');
  const noteSchema = z.object({ id: z.string(), body: z.number() });
  assert.throws(
    () => parseStoredRow(noteSchema, stored, { database, table: 'notes', project }),
    error =>
      error instanceof Error &&
      ['projectDataInvalid', database.file, 'notes.body'].every(part => error.message.includes(part)),
  );
});

test('a closed database rejects further requests', async context => {
  const { database } = await openNotes(context);
  await database.close();
  await assert.rejects(database.read('SELECT 1'), /projectStorageClosed/);
});
