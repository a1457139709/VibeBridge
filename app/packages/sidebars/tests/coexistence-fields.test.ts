import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { encodeMessage } from '../../localization/messages';
import { buildCoexistenceSchemaShape, buildDefaultCoexistenceSettings, Coexistence } from '../contract';

test('by default the sidebar squeezes the workspace and the detail overlays it', () => {
  assert.deepEqual(buildDefaultCoexistenceSettings(), {
    sidebarCoexistence: Coexistence.squeeze,
    detailCoexistence: Coexistence.overlay,
  });
});

test('reading stored coexistence keeps valid choices and falls back to the default for each unknown one', () => {
  const reading = z.object(buildCoexistenceSchemaShape(true));
  assert.deepEqual(reading.parse({ sidebarCoexistence: Coexistence.overlay, detailCoexistence: Coexistence.squeeze }), {
    sidebarCoexistence: Coexistence.overlay,
    detailCoexistence: Coexistence.squeeze,
  });
  assert.deepEqual(reading.parse({ sidebarCoexistence: 'float', detailCoexistence: 'beside' }), {
    sidebarCoexistence: Coexistence.squeeze,
    detailCoexistence: Coexistence.overlay,
  });
});

test('saving an unknown coexistence is refused with the message for that field', () => {
  const saving = z.object(buildCoexistenceSchemaShape(false));
  const messages = saving
    .safeParse({ sidebarCoexistence: 'float', detailCoexistence: 'beside' })
    .error?.issues.map(issue => issue.message);
  assert.deepEqual(messages, [encodeMessage('sidebarCoexistenceInvalid'), encodeMessage('detailCoexistenceInvalid')]);
});
