import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInitials } from '../index';

test('initials take the first letter of each word, whatever separates the words', () => {
  assert.equal(formatInitials(' deep  module-example_package '), 'DMEP');
});
