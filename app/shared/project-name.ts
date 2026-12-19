import { encodeReference, type MessageReference } from '../packages/localization/messages';

export type ProjectNameProblem = { kind: 'required' } | { kind: 'controls' };

export function hasControlCharacters(name: string): boolean {
  return /[\p{Cc}\u2028\u2029]/u.test(name);
}

export function findProjectNameProblem(name: string): ProjectNameProblem | null {
  if (hasControlCharacters(name)) return { kind: 'controls' };
  return name.trim() ? null : { kind: 'required' };
}

export function toProjectNameMessage(problem: ProjectNameProblem): MessageReference {
  switch (problem.kind) {
    case 'required':
      return { id: 'nameRequired' };
    case 'controls':
      return { id: 'nameControls' };
  }
}

export function validateProjectName(name: string): void {
  const problem = findProjectNameProblem(name);
  if (problem) throw new Error(encodeReference(toProjectNameMessage(problem)));
}

export function toProjectName(directory: string): string {
  const leaf = directory.replace(/\/+$/, '').split('/').at(-1) ?? '';
  return leaf
    .replace(/\r\n|[\r\n\t\u0085\u2028\u2029]/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim();
}
