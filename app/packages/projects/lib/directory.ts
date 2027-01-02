import type { MessageReference } from '#packages/localization/messages';

export type DirectoryProblem =
  | { kind: 'missing' }
  | { kind: 'notDirectory' }
  | { kind: 'duplicate'; projectId: string; projectName: string };
export type DirectoryInspection =
  | { ok: true; directory: string; name: string }
  | { ok: false; problem: DirectoryProblem };

export type DirectoryCheckProblem = DirectoryProblem | { kind: 'checkFailed' };
export type DirectoryFieldProblem = DirectoryCheckProblem | { kind: 'required' };

export function toDirectoryProblemMessage(problem: DirectoryFieldProblem, form: 'create' | 'edit'): MessageReference {
  switch (problem.kind) {
    case 'required':
      return { id: 'directoryRequired' };
    case 'missing':
    case 'notDirectory':
    case 'checkFailed':
      return { id: 'directoryInvalid' };
    case 'duplicate':
      return { id: form === 'create' ? 'duplicateCreate' : 'duplicateEdit', values: { name: problem.projectName } };
  }
}
