import type { DirectoryCheckProblem, DirectoryFieldProblem } from '../../shared/directory-problem';
import type { DirectoryInspection } from '../../shared/model';

export type DirectoryCheck = Extract<DirectoryInspection, { ok: true }> | { ok: false; problem: DirectoryCheckProblem };

export interface DirectoryFieldInput {
  input: string;
  touched: boolean;
  inspectedDirectory?: { input: string; check: DirectoryCheck } | undefined;
  editedProject?: { projectId: string; directory: string };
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

export function presentDirectoryField({
  input,
  touched,
  inspectedDirectory,
  editedProject,
}: DirectoryFieldInput): DirectoryField {
  const buildUsableField = (directory: string): DirectoryField => ({
    directory,
    checking: false,
    problem: null,
    changed: editedProject !== undefined && directory !== editedProject.directory,
    canSave: true,
  });
  if (!input) return buildBlockedField(touched ? { kind: 'required' } : null);
  const check = inspectedDirectory?.input === input ? inspectedDirectory.check : undefined;
  if (!check)
    return editedProject && input === editedProject.directory
      ? buildUsableField(editedProject.directory)
      : buildBlockedField(null, true);
  if (check.ok) return buildUsableField(check.directory);
  const { problem } = check;
  if (editedProject && problem.kind === 'duplicate' && problem.projectId === editedProject.projectId)
    return buildUsableField(editedProject.directory);
  return buildBlockedField(problem);
}
