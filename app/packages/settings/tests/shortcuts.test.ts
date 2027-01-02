import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeMessage } from '#packages/localization/messages';
import { buildDefaultShortcuts, findShortcutConflicts, findShortcutFormatError, toShortcutBinding } from '../shortcuts';

test('shortcut recording uses physical keys, ignores composition and distinguishes conflicts from invalid formats', () => {
  const key = { code: 'BracketLeft', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, isComposing: false };
  assert.equal(toShortcutBinding(key), 'Command+Shift+[');
  assert.equal(toShortcutBinding({ ...key, isComposing: true }), undefined);
  assert.equal(toShortcutBinding({ ...key, metaKey: false }), undefined);
  assert.equal(findShortcutFormatError('Command+Shift+['), undefined);
  for (const binding of ['Shift+W', 'Shift+Command+W', 'Command+Command+W', 'Command+Escape', 'Command+k'])
    assert.ok(findShortcutFormatError(binding));
  assert.deepEqual(
    findShortcutConflicts({
      ...buildDefaultShortcuts(),
      previousPanel: 'Command+K',
      nextPanel: 'Command+K',
      addPanel: 'Command+C',
    }),
    [
      { binding: 'Command+K', actions: ['previousPanel', 'nextPanel'], systemAction: undefined },
      { binding: 'Command+C', actions: ['addPanel'], systemAction: encodeMessage('copy') },
    ],
  );
});
