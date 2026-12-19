import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { encodeMessage } from '../../localization/messages';
import { buildAppearanceSchemaShape, buildDefaultAppearanceSettings, Theme } from '../contract';

test('by default the appearance follows the system theme', () => {
  assert.deepEqual(buildDefaultAppearanceSettings(), { theme: Theme.system });
});

test('reading a stored theme keeps a valid choice and falls back to the system theme for an unknown one', () => {
  const reading = z.object(buildAppearanceSchemaShape(true));
  assert.deepEqual(reading.parse({ theme: Theme.dark }), { theme: Theme.dark });
  assert.deepEqual(reading.parse({ theme: 'sepia' }), { theme: Theme.system });
});

test('saving an unknown theme is refused with the theme message', () => {
  const saving = z.object(buildAppearanceSchemaShape(false));
  const messages = saving.safeParse({ theme: 'sepia' }).error?.issues.map(issue => issue.message);
  assert.deepEqual(messages, [encodeMessage('themeInvalid')]);
});
