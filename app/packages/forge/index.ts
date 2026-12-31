import { ForgeId } from './lib/forge-id';
import type { Forge } from './lib/forge';
import { createGithubForge } from './lib/github/forge';
import { createGhRunner, type GhRunner } from './lib/github/gh-runner';

export type { Forge };
export type Forges = Record<ForgeId, Forge>;
export const createForges = (environment: NodeJS.ProcessEnv, gh: GhRunner = createGhRunner(environment)): Forges => ({
  github: createGithubForge(gh),
});
export const defaultForgeId: ForgeId = ForgeId.github;
