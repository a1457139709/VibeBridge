import test from 'node:test';
import assert from 'node:assert/strict';
import { toSlug } from '../index';

test('a title becomes one lowercase slug, with punctuation and spaces between words as single dashes', () => {
  assert.equal(toSlug('  Deep modules: a Small interface! '), 'deep-modules-a-small-interface');
});
