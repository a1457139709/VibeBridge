import type { ListFilter, ListQuery } from '../../../shared/forge/forge';
import { createForges } from '../forges';
import { answerGh, type GhState } from '../../../../tests/fixtures/fake-github.cjs';
import { boundRepository, toRepositoryReference } from '../../../../tests/support/fake-forge';

export type GhRunner = NonNullable<Parameters<typeof createForges>[1]>;
type GhEnvironment = Parameters<GhRunner['runGhProcess']>[1];

export function createMemoryGh(initial: GhState) {
  const state: GhState = structuredClone(initial);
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
  return { gh, forge: createForges({}, gh.runner).github };
}

export const githubRepository = (path: string, id: string) => toRepositoryReference({ id, path });
export const accountWithBoundRepository = {
  account: 'octo',
  repositories: [{ id: Number(boundRepository.id), path: boundRepository.path }],
} satisfies GhState;
export const firstPageQuery = (filter: Partial<ListFilter> = {}): ListQuery => ({
  filter: { search: '', state: 'open', labels: [], ...filter },
  cursor: null,
});
