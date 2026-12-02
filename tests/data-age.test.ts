import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDataAge } from '../app/renderer/forge/data-age';

const fetchedAt = '2026-12-02T08:00:00.000Z';

test('a list not loaded yet shows no age', () => {
  assert.deepEqual(presentDataAge({ fetchedAt: null, loading: false }), { kind: 'none' });
});

test('a list that is loading shows it is updating, whether or not one was fetched before', () => {
  assert.deepEqual(presentDataAge({ fetchedAt: null, loading: true }), { kind: 'updating' });
  assert.deepEqual(presentDataAge({ fetchedAt, loading: true }), { kind: 'updating' });
});

test('a fetched list shows when it was fetched', () => {
  assert.deepEqual(presentDataAge({ fetchedAt, loading: false }), { kind: 'fetched', fetchedAt });
});
