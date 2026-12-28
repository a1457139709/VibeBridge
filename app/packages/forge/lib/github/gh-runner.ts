import { execFile } from 'node:child_process';
import { ExecutableNotFoundError, resolveExecutable } from '../../../../terminal/environment';

interface GhEnvironment {
  GH_HOST: string;
  GH_PROMPT_DISABLED: '1';
  GH_NO_UPDATE_NOTIFIER: '1';
}

export type GhProcessOutcome =
  | { kind: 'notFound' }
  | { kind: 'exited'; code: number | null; stdout: string; stderr: string };

export interface GhRunner {
  runGhProcess(args: readonly string[], environment: GhEnvironment): Promise<GhProcessOutcome>;
}

export function createGhRunner(environment: NodeJS.ProcessEnv): GhRunner {
  return {
    async runGhProcess(args, ghEnvironment) {
      let program: string;
      try {
        program = await resolveExecutable('gh', environment);
      } catch (thrown) {
        if (!(thrown instanceof ExecutableNotFoundError)) throw thrown;
        return { kind: 'notFound' };
      }
      return new Promise(resolve => {
        execFile(
          program,
          args,
          { env: { ...environment, ...ghEnvironment }, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
          (error, stdout, stderr) => {
            if (!error) return resolve({ kind: 'exited', code: 0, stdout, stderr });
            if (error.code === 'ENOENT') return resolve({ kind: 'notFound' });
            const code = typeof error.code === 'number' ? error.code : null;
            resolve({ kind: 'exited', code, stdout, stderr: stderr || error.message });
          },
        );
      });
    },
  };
}
