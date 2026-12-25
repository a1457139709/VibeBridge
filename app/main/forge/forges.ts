import { ForgeId } from '../../shared/forge/forge';
import { createGithubForge } from './github/forge';
import { createGhRunner } from './github/gh-runner';
import type { Forge } from './forge';

export type Forges = Record<ForgeId, Forge>;
export const createForges = (environment: NodeJS.ProcessEnv): Forges => ({
  github: createGithubForge(createGhRunner(environment)),
});
export const defaultForgeId: ForgeId = ForgeId.github;
