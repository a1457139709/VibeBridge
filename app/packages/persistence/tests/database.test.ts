import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { testDirectory } from '#test-support/directory';
import { Database, type StorageFormat } from '../index';

const notesFormat: StorageFormat = {
  definition: 'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL, draft TEXT);',
};
const insertNote = (id: number, body: string | null) => ({
  sql: 'INSERT INTO notes (id, body) VALUES (?,?)',
  parameters: [id, body],
});

async function createDatabaseFile(context: TestContext) {
  return join(await testDirectory(context, 'database'), 'nested', 'notes.sqlite');
}

test('written rows read back after the database reopens', async context => {
  const file = await createDatabaseFile(context);
  const written = await Database.open(file, [notesFormat]);
  await written.write([insertNote(1, 'first'), insertNote(2, 'second')]);
  await written.close();
  const reopened = await Database.open(file, [notesFormat]);
  try {
    assert.deepEqual(await reopened.read('SELECT id, body FROM notes WHERE id>?', [1]), [{ id: 2, body: 'second' }]);
  } finally {
    await reopened.close();
  }
});

test('a write whose later statement fails stores none of its statements and leaves the database usable', async context => {
  const database = await Database.open(await createDatabaseFile(context), [notesFormat]);
  try {
    await assert.rejects(database.write([insertNote(1, 'first'), insertNote(2, null)]), /projectStorageFailed/);
    assert.deepEqual(await database.read('SELECT id FROM notes'), []);
    await database.write([insertNote(3, 'third')]);
    assert.deepEqual(await database.read('SELECT id FROM notes'), [{ id: 3 }]);
  } finally {
    await database.close();
  }
});

test('a dropped column is removed with its data while the other columns stay', async context => {
  const file = await createDatabaseFile(context);
  const earlier = await Database.open(file, [notesFormat]);
  await earlier.write([insertNote(1, 'first')]);
  await earlier.close();
  const current = await Database.open(file, [
    { ...notesFormat, droppedColumns: [{ table: 'notes', column: 'draft' }] },
  ]);
  try {
    assert.deepEqual(await current.read('SELECT * FROM notes'), [{ id: 1, body: 'first' }]);
  } finally {
    await current.close();
  }
});

test('reopening after a column was dropped leaves the file unchanged', async context => {
  const file = await createDatabaseFile(context);
  const formats = [{ ...notesFormat, droppedColumns: [{ table: 'notes', column: 'draft' }] }];
  await (await Database.open(file, formats)).close();
  const before = await readFile(file);
  await (await Database.open(file, formats)).close();
  assert.deepEqual(await readFile(file), before);
});

test('a format whose definition fails keeps the database closed', async context => {
  const file = await createDatabaseFile(context);
  await assert.rejects(Database.open(file, [{ definition: 'CREATE TABLE' }]), /projectStorageFailed/);
});

test('requests after closing are rejected', async context => {
  const database = await Database.open(await createDatabaseFile(context), [notesFormat]);
  await database.close();
  await assert.rejects(database.read('SELECT * FROM notes'), /projectStorageClosed/);
});
