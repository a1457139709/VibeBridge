import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeMessage } from '#packages/localization/messages';
import { panelCounts } from '#test-support/panel-counts';
import {
  findProjectNameProblem,
  listAssignedPanelTypes,
  toProjectName,
  toProjectNameMessage,
  validateProjectDraft,
  type ProjectDraft,
} from '../index';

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
