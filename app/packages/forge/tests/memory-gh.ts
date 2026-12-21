import { ForgeId, ListState, type ListFilter, type ListQuery, type RepositoryReference } from '../contract';
import { createForges, type Forge, type GhEnvironment, type GhRunner } from '../main';
import { answerGh, type GhState } from '../../../../tests/fixtures/fake-github.cjs';

const boundRepository = { id: '7001', path: 'octo/tools' };
const toRepositoryReference = ({ id, path }: { id: string; path: string }): RepositoryReference => ({
  forge: ForgeId.github,
  host: 'github.com',
  id,
  path,
});
export const binding = toRepositoryReference(boundRepository);
export const onDay = (day: number) => new Date(Date.UTC(2026, 0, 1 + day)).toISOString();

export const createGithubForge = (gh: GhRunner): Forge => createForges(gh)[ForgeId.github];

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
  return { gh, forge: createGithubForge(gh.runner) };
}

export const githubRepository = (path: string, id: string) => toRepositoryReference({ id, path });
export const accountWithBoundRepository = {
  account: 'octo',
  repositories: [{ id: Number(boundRepository.id), path: boundRepository.path }],
} satisfies GhState;
export const firstPageQuery = (filter: Partial<ListFilter> = {}): ListQuery => ({
  filter: { search: '', state: ListState.open, labels: [], ...filter },
  cursor: null,
});
