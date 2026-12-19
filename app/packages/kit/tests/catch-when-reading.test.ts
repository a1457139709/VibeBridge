import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { catchWhenReading } from '../catch-when-reading';

test('when reading, an invalid value is replaced by the fallback', () => {
  assert.equal(catchWhenReading(true, z.number(), 7).parse('seven'), 7);
  assert.equal(catchWhenReading(true, z.number(), 7).parse(3), 3);
});

test('when saving, an invalid value is refused', () => {
  assert.equal(catchWhenReading(false, z.number(), 7).safeParse('seven').success, false);
});
