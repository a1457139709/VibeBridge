import { useState, type ClipboardEvent } from 'react';
import { wait } from '../../ui/timer';
import { useRequestResult } from './request-result';
import { hasControlCharacters, type ProjectNameProblem } from './project-name';
import { toErrorMessage } from '../../kit/caught-error';
import type { DirectoryCheck } from './directory-field';
import type { ProjectsClient } from '../contract';

const inspectionDelay = 180;

export function useInspectedDirectory(input: string, reportFailure: (message: string) => void) {
  const check = useRequestResult<DirectoryCheck>(
    input || undefined,
    async (directory, signal) => {
      await wait(inspectionDelay, signal);
      const workbench: ProjectsClient = window.workbench;
      return workbench.inspectDirectory(directory);
    },
    error => {
      reportFailure(toErrorMessage(error));
      return { ok: false, problem: { kind: 'checkFailed' } };
    },
  );
  return check && { input, check };
}

export function usePastedNameProblem() {
  const [problem, setProblem] = useState<ProjectNameProblem | null>(null);
  return {
    problem,
    clear: () => setProblem(null),
    blockPasteWithControls(event: ClipboardEvent<HTMLInputElement>) {
      if (hasControlCharacters(event.clipboardData.getData('text'))) {
        event.preventDefault();
        setProblem({ kind: 'controls' });
      } else setProblem(null);
    },
  };
}
