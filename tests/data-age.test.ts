import test from 'node:test';
import assert from 'node:assert/strict';
import { presentDataAge } from '../app/packages/forge-sidebar/lib/data-age';
import { openNoFilter } from './support/bound-workbench';

const fetchedAt = '2026-12-02T08:00:00.000Z';
const loaded = { fetchedAt, filter: openNoFilter };
const searched = { ...openNoFilter, search: 'x' };

test('a list not loaded yet shows no age, even while its first load runs', () => {
  assert.deepEqual(presentDataAge({ loaded: null, filter: openNoFilter, loading: false, failed: false }), {
    kind: 'none',
  });
  assert.deepEqual(presentDataAge({ loaded: null, filter: openNoFilter, loading: true, failed: false }), {
    kind: 'none',
  });
});

test('a loaded list that is loading again shows it is updating', () => {
  assert.deepEqual(presentDataAge({ loaded, filter: openNoFilter, loading: true, failed: false }), {
    kind: 'updating',
  });
  assert.deepEqual(presentDataAge({ loaded, filter: openNoFilter, loading: true, failed: true }), {
    kind: 'updating',
  });
});

test('a list loading for a changed filter shows it is updating', () => {
  assert.deepEqual(presentDataAge({ loaded, filter: searched, loading: true, failed: false }), { kind: 'updating' });
});

test('a fetched list shows when it was fetched', () => {
  assert.deepEqual(presentDataAge({ loaded, filter: openNoFilter, loading: false, failed: false }), {
    kind: 'fetched',
    fetchedAt,
    failed: false,
  });
});

test('a fetched list whose last update failed shows its age as failed', () => {
  assert.deepEqual(presentDataAge({ loaded, filter: openNoFilter, loading: false, failed: true }), {
    kind: 'fetched',
    fetchedAt,
    failed: true,
  });
});

test('a list of another filter, still cached because loading the shown filter failed, shows no age', () => {
  assert.deepEqual(presentDataAge({ loaded, filter: searched, loading: false, failed: true }), { kind: 'none' });
});
