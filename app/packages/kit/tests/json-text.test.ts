import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parseJsonText } from '../json-text';

const widthSchema = z.object({ width: z.number() });

test('JSON text the schema accepts gives its data', () => {
  assert.deepEqual(parseJsonText('{"width": 240}', widthSchema), { success: true, data: { width: 240 } });
});

test('text that is not JSON gives no data', () => {
  assert.deepEqual(parseJsonText('{"width": ', widthSchema), { success: false });
});

test('JSON the schema refuses gives no data', () => {
  assert.deepEqual(parseJsonText('{"width": "wide"}', widthSchema), { success: false });
});
