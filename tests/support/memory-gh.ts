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
