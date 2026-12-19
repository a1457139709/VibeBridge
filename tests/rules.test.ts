import { encodeMessage } from '../app/packages/localization/messages';
import assert from 'node:assert/strict';
import test from 'node:test';
import { toProjectName, toProjectNameMessage, findProjectNameProblem } from '../app/shared/project-name';
import { listAssignedPanelTypes, validateDraft, type ProjectDraft } from '../app/shared/model';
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
  const draft: ProjectDraft = { name: ' ', directory: '/', total: 1, counts: panelCounts({ codex: 1 }) };
  assert.throws(() => validateDraft(draft), { message: encodeMessage('nameRequired') });
  assert.throws(() => validateDraft({ ...draft, name: 'a\nb' }), { message: encodeMessage('nameControls') });
});

test('panel counts per panel type require integral bounded counts and exactly the project total', () => {
  const draft: ProjectDraft = { name: 'Example', directory: '/', total: 3, counts: panelCounts({ codex: 1, pi: 2 }) };
  assert.doesNotThrow(() => validateDraft(draft));
  assert.deepEqual(listAssignedPanelTypes(draft), ['codex', 'pi', 'pi']);
  for (const total of [0, 11, 1.5, NaN]) assert.throws(() => validateDraft({ ...draft, total }), /windowCountInvalid/);
  for (const count of [-1, 0.5, 11, NaN, 0, 2])
    assert.throws(() => validateDraft({ ...draft, counts: { ...draft.counts, codex: count } }), /assignmentInvalid/);
  assert.doesNotThrow(() => validateDraft({ ...draft, total: 10, counts: panelCounts({ codex: 10 }) }));
});
