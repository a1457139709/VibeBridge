import { ForgeId } from './contract';
import { createGithubForge } from './lib/github/forge';
import type { GhRunner } from './lib/github/gh-runner';
import type { Forge } from './lib/forge';

export type { Forge } from './lib/forge';
export { createGhRunner, type GhEnvironment, type GhRunner } from './lib/github/gh-runner';
export { readOriginUrl } from './lib/origin';
export { storedRepositorySchema, toRepositoryReference } from './lib/stored-repository';

export type Forges = Record<ForgeId, Forge>;
export const createForges = (gh: GhRunner): Forges => ({
  github: createGithubForge(gh),
});
export const defaultForge: ForgeId = ForgeId.github;
