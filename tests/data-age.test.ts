import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDataAge } from '../app/renderer/forge/data-age';

const fetchedAt = '2026-12-02T08:00:00.000Z';

test('a list not loaded yet shows no age, even while its first load runs', () => {
  assert.deepEqual(presentDataAge({ fetchedAt: null, loading: false, failed: false }), { kind: 'none' });
  assert.deepEqual(presentDataAge({ fetchedAt: null, loading: true, failed: false }), { kind: 'none' });
});

test('a loaded list that is loading again shows it is updating', () => {
  assert.deepEqual(presentDataAge({ fetchedAt, loading: true, failed: false }), { kind: 'updating' });
  assert.deepEqual(presentDataAge({ fetchedAt, loading: true, failed: true }), { kind: 'updating' });
});

test('a fetched list shows when it was fetched', () => {
  assert.deepEqual(presentDataAge({ fetchedAt, loading: false, failed: false }), {
    kind: 'fetched',
    fetchedAt,
    failed: false,
  });
});

test('a fetched list whose last update failed shows its age as failed', () => {
  assert.deepEqual(presentDataAge({ fetchedAt, loading: false, failed: true }), {
    kind: 'fetched',
    fetchedAt,
    failed: true,
  });
});
