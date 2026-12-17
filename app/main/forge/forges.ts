import { ForgeId } from '../../shared/forge/forge';
import { createGithubForge } from './github/forge';
import type { Forge } from './forge';

export type Forges = Record<ForgeId, Forge>;
export const createForges = (): Forges => ({ github: createGithubForge() });
export const defaultForge: ForgeId = ForgeId.github;
