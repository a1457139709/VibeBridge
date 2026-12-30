import test from 'node:test';
import assert from 'node:assert/strict';
import { readProcessTable } from '#terminal/processes';

function suspendEventLoop(durationMs: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, durationMs);
}

for (const includeOwners of [false, true])
  test(`a process table read across a suspension still lists running processes (owners: ${includeOwners})`, async () => {
    const tablePromise = readProcessTable(includeOwners);
    suspendEventLoop(1100);
    const table = await tablePromise;
    assert.ok(table.some(row => row.pid === process.pid));
  });
