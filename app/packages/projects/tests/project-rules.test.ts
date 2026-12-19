import { encodeMessage, encodeReference } from '../../localization/messages';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  listAssignedPanelTypes,
  toDirectoryProblemMessage,
  validateDraft,
  validateProjectName,
  type ProjectDraft,
} from '../contract';
import { PanelType } from '../../panel-types/contract';
import { panelCounts } from './support/panel-counts';

test('project names reject controls and accept any other non-blank text as written', () => {
  assert.throws(() => validateProjectName('  '), { message: encodeMessage('nameRequired') });
  for (const control of ['\n', '\r', '\t', '\u0000', '\u007f', '\u0085', '\u2028', '\u2029']) {
    assert.throws(() => validateProjectName(`name${control}tail`), { message: encodeMessage('nameControls') });
  }
  assert.doesNotThrow(() => validateProjectName('  👩🏽‍💻 Name " $ &  '));
});

test('each project name problem maps to its message', () => {
  assert.throws(() => validateProjectName(' '), { message: encodeReference({ id: 'nameRequired' }) });
  assert.throws(() => validateProjectName('a\nb'), { message: encodeReference({ id: 'nameControls' }) });
});

test('a draft with a project name problem is rejected with that problem enveloped', () => {
  const draft: ProjectDraft = { name: ' ', directory: '/', total: 1, counts: panelCounts({ codex: 1 }) };
  assert.throws(() => validateDraft(draft), { message: encodeMessage('nameRequired') });
  assert.throws(() => validateDraft({ ...draft, name: 'a\nb' }), { message: encodeMessage('nameControls') });
});

test('panel counts per panel type require integral bounded counts and exactly the project total', () => {
  const draft: ProjectDraft = { name: 'Example', directory: '/', total: 3, counts: panelCounts({ codex: 1, pi: 2 }) };
  assert.doesNotThrow(() => validateDraft(draft));
  assert.deepEqual(listAssignedPanelTypes(draft), [PanelType.codex, PanelType.pi, PanelType.pi]);
  for (const total of [0, 11, 1.5, NaN]) assert.throws(() => validateDraft({ ...draft, total }), /windowCountInvalid/);
  for (const count of [-1, 0.5, 11, NaN, 0, 2])
    assert.throws(() => validateDraft({ ...draft, counts: { ...draft.counts, codex: count } }), /assignmentInvalid/);
  assert.doesNotThrow(() => validateDraft({ ...draft, total: 10, counts: panelCounts({ codex: 10 }) }));
});

test('each directory problem maps to its message for the form that shows it', () => {
  assert.deepEqual(toDirectoryProblemMessage({ kind: 'required' }, 'create'), { id: 'directoryRequired' });
  for (const kind of ['missing', 'notDirectory', 'checkFailed'] as const)
    assert.deepEqual(toDirectoryProblemMessage({ kind }, 'edit'), { id: 'directoryInvalid' });
  const duplicate = { kind: 'duplicate', projectId: 'other', projectName: 'Other' } as const;
  assert.deepEqual(toDirectoryProblemMessage(duplicate, 'create'), {
    id: 'duplicateCreate',
    values: { name: 'Other' },
  });
  assert.deepEqual(toDirectoryProblemMessage(duplicate, 'edit'), { id: 'duplicateEdit', values: { name: 'Other' } });
});
