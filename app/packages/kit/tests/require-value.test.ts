import test from 'node:test';
import assert from 'node:assert/strict';
import { requireValue } from '../require-value';

test('a present value is given back as it is, falsy ones included', () => {
  assert.equal(requireValue(0, 'the width'), 0);
  assert.equal(requireValue('', 'the title'), '');
});

test('a missing value raises an error naming what is missing', () => {
  assert.throws(() => requireValue(null, 'the sidebar'), { message: 'Missing the sidebar' });
  assert.throws(() => requireValue(undefined, 'the sidebar'), { message: 'Missing the sidebar' });
});
