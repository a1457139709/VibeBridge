import { encodeMessage } from '../app/shared/messages';
import assert from 'node:assert/strict';
import test from 'node:test';
import { toProjectName, toProjectNameMessage, findProjectNameProblem } from '../app/shared/project-name';
import {
  arrangePanels,
  listAssignedPanelTypes,
  parseLayout,
  validateProjectDraft,
  type Layout,
  type ProjectDraft,
} from '../app/shared/model';
import { buildLayoutBoxes } from '../app/shared/layout';
import {
  buildDefaultShortcuts,
  findShortcutConflicts,
  toShortcutBinding,
  findShortcutFormatError,
} from '../app/shared/settings/shortcuts';
import { panelCounts } from './support/panel-counts';

test('project names reject controls and clean only automatic directory names', () => {
  assert.deepEqual(findProjectNameProblem('  '), { kind: 'required' });
  for (const control of ['\n', '\r', '\t', '\u0000', '\u007f', '\u0085', '\u2028', '\u2029']) {
    assert.deepEqual(findProjectNameProblem(`name${control}tail`), { kind: 'controls' });
  }
  assert.equal(findProjectNameProblem('  👩🏽‍💻 Name " $ &  '), null);
  assert.equal(toProjectName('/projects/  👩🏽‍💻 Name\r\nnext\t\u0001\u007f  /'), '👩🏽‍💻 Name next');
  assert.equal(toProjectName('/projects/\u0001\t '), '');
});

test('each project name problem maps to its message', () => {
  assert.deepEqual(toProjectNameMessage({ kind: 'required' }), { id: 'nameRequired' });
  assert.deepEqual(toProjectNameMessage({ kind: 'controls' }), { id: 'nameControls' });
});

test('a draft with a project name problem is rejected with that problem enveloped', () => {
  const draft: ProjectDraft = {
    name: ' ',
    directory: '/',
    panelCount: 1,
    panelCountsByType: panelCounts({ codex: 1 }),
  };
  assert.throws(() => validateProjectDraft(draft), { message: encodeMessage('nameRequired') });
  assert.throws(() => validateProjectDraft({ ...draft, name: 'a\nb' }), { message: encodeMessage('nameControls') });
});

test('panel counts per panel type require integral bounded counts and exactly the project total', () => {
  const draft: ProjectDraft = {
    name: 'Example',
    directory: '/',
    panelCount: 3,
    panelCountsByType: panelCounts({ codex: 1, pi: 2 }),
  };
  assert.doesNotThrow(() => validateProjectDraft(draft));
  assert.deepEqual(listAssignedPanelTypes(draft), ['codex', 'pi', 'pi']);
  for (const panelCount of [0, 11, 1.5, NaN])
    assert.throws(() => validateProjectDraft({ ...draft, panelCount }), /windowCountInvalid/);
  for (const count of [-1, 0.5, 11, NaN, 0, 2])
    assert.throws(
      () => validateProjectDraft({ ...draft, panelCountsByType: { ...draft.panelCountsByType, codex: count } }),
      /assignmentInvalid/,
    );
  assert.doesNotThrow(() =>
    validateProjectDraft({ ...draft, panelCount: 10, panelCountsByType: panelCounts({ codex: 10 }) }),
  );
});

test('nested layout coordinates preserve spatial relationships and invalid saves are rejected', () => {
  const layout = {
    axis: 'row' as const,
    ratio: 0.25,
    first: { panel: 'a' },
    second: {
      axis: 'column' as const,
      ratio: 0.5,
      first: { panel: 'b' },
      second: { panel: 'c' },
    },
  };
  assert.deepEqual(
    [...buildLayoutBoxes(layout).boxesByPanelId],
    [
      ['a', { x: 0, y: 0, width: 0.25, height: 1 }],
      ['b', { x: 0.25, y: 0, width: 0.75, height: 0.5 }],
      ['c', { x: 0.25, y: 0.5, width: 0.75, height: 0.5 }],
    ],
  );
  const panels = ['a', 'b', 'c'].map(id => ({ id, type: 'codex' as const }));
  assert.deepEqual(parseLayout(layout, panels), layout);
  assert.equal(parseLayout(null, []), null);
  for (const ratio of [0, 1, -0.1, NaN, Infinity])
    assert.throws(() => parseLayout({ ...layout, ratio }, panels), /layoutInvalid/);
  for (const invalid of [
    'row',
    { ...layout, axis: 'diagonal' },
    { ...layout, first: { panel: 'a', size: 1 } },
    { ...layout, weight: 1 },
    undefined,
  ])
    assert.throws(() => parseLayout(invalid, panels), /layoutInvalid/);
  const nested = (depth: number) =>
    Array.from({ length: depth }, (_, level) => `p${level}`).reduce<Layout>(
      (node, id) => ({ axis: 'row', ratio: 0.5, first: node, second: { panel: id } }),
      { panel: 'innermost' },
    );
  const nestedPanels = (depth: number) =>
    ['innermost', ...Array.from({ length: depth }, (_, level) => `p${level}`)].map(id => ({
      id,
      type: 'codex' as const,
    }));
  assert.doesNotThrow(() => parseLayout(nested(10), nestedPanels(10)));
  assert.throws(() => parseLayout(nested(11), nestedPanels(11)), /layoutInvalid/);
  assert.throws(() => parseLayout({ ...layout, first: { panel: 'b' } }, panels), /layoutMismatch/);
  assert.throws(() => parseLayout(null, panels), /layoutMismatch/);
  assert.equal(arrangePanels([]), null);
  assert.deepEqual(arrangePanels(['a']), { panel: 'a' });
  assert.deepEqual(arrangePanels(['a', 'b'], 'column'), {
    axis: 'column',
    ratio: 0.5,
    first: { panel: 'a' },
    second: { panel: 'b' },
  });
  assert.deepEqual(arrangePanels(['a', 'b', 'c']), {
    axis: 'column',
    ratio: 0.58,
    first: { panel: 'a' },
    second: { axis: 'row', ratio: 0.5, first: { panel: 'b' }, second: { panel: 'c' } },
  });
});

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
