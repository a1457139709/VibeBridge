import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { encodeMessage } from '../../localization/messages';
import { buildDefaultLayoutSettings, buildLayoutSettingsSchemaShape, DefaultLayout } from '../contract';

test('by default new panels are laid out automatically', () => {
  assert.deepEqual(buildDefaultLayoutSettings(), { defaultLayout: DefaultLayout.auto });
});

test('reading a stored default layout keeps a valid choice and falls back to automatic for an unknown one', () => {
  const reading = z.object(buildLayoutSettingsSchemaShape(true));
  assert.deepEqual(reading.parse({ defaultLayout: DefaultLayout.column }), { defaultLayout: DefaultLayout.column });
  assert.deepEqual(reading.parse({ defaultLayout: 42 }), { defaultLayout: DefaultLayout.auto });
});

test('saving an unknown default layout is refused with the layout preference message', () => {
  const saving = z.object(buildLayoutSettingsSchemaShape(false));
  const messages = saving.safeParse({ defaultLayout: 42 }).error?.issues.map(issue => issue.message);
  assert.deepEqual(messages, [encodeMessage('layoutPreferenceInvalid')]);
});
