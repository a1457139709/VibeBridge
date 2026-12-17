import type { DirectoryCheckProblem, DirectoryFieldProblem } from '../../shared/directory-problem';
import type { DirectoryInspection } from '../../shared/model';

export type DirectoryCheck = Extract<DirectoryInspection, { ok: true }> | { ok: false; problem: DirectoryCheckProblem };

export interface DirectoryFieldInput {
  input: string;
  touched: boolean;
  checked?: { input: string; check: DirectoryCheck } | undefined;
  editing?: { projectId: string; directory: string };
}

export interface DirectoryField {
  directory: string | null;
  checking: boolean;
  problem: DirectoryFieldProblem | null;
  changed: boolean;
  canSave: boolean;
}

const buildBlockedField = (problem: DirectoryFieldProblem | null, checking = false): DirectoryField => ({
  directory: null,
  checking,
  problem,
  changed: false,
  canSave: false,
});

export function presentDirectoryField({ input, touched, checked, editing }: DirectoryFieldInput): DirectoryField {
  const buildUsableField = (directory: string): DirectoryField => ({
    directory,
    checking: false,
    problem: null,
    changed: editing !== undefined && directory !== editing.directory,
    canSave: true,
  });
  if (!input) return buildBlockedField(touched ? { kind: 'required' } : null);
  const check = checked?.input === input ? checked.check : undefined;
  if (!check)
    return editing && input === editing.directory ? buildUsableField(editing.directory) : buildBlockedField(null, true);
  if (check.ok) return buildUsableField(check.directory);
  const { problem } = check;
  if (editing && problem.kind === 'duplicate' && problem.projectId === editing.projectId)
    return buildUsableField(editing.directory);
  return buildBlockedField(problem);
}
