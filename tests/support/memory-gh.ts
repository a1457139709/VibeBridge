import type { ListFilter, ListQuery, RepositoryReference } from '../../app/shared/forge/forge';
import { createGithubForge } from '../../app/main/forge/github/forge';
import type { GhEnvironment, GhRunner } from '../../app/main/forge/github/gh-runner';
import { answerGh, type GhState } from '../fixtures/fake-github.cjs';

export function createMemoryGh(initial: GhState) {
  let state: GhState = structuredClone(initial);
  let installed = true;
  let asked: { args: string[]; environment: GhEnvironment }[] = [];
  const runner: GhRunner = {
    async runGhProcess(args, environment) {
      asked.push({ args: [...args], environment });
      if (!installed) return { kind: 'notFound' };
      return { kind: 'exited', ...answerGh(state, args) };
    },
  };
  return {
    runner,
    set(next: GhState) {
      state = structuredClone(next);
    },
    takeCalls() {
      const calls = asked;
      asked = [];
      return calls;
    },
    uninstall() {
      installed = false;
    },
  };
}

export function createMemoryGithubForge(state: GhState) {
  const gh = createMemoryGh(state);
  return { gh, forge: createGithubForge(gh.runner) };
}

export const githubRepository = (path: string, id: string): RepositoryReference => ({
  forge: 'github',
  host: 'github.com',
  id,
  path,
});
export const toolsAccount = { account: 'octo', repositories: [{ id: 7001, path: 'octo/tools' }] } satisfies GhState;
export const tools = githubRepository('octo/tools', '7001');
export const firstPage = (filter: Partial<ListFilter> = {}): ListQuery => ({
  filter: { search: '', state: 'open', labels: [], ...filter },
  cursor: null,
});
export const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString();
