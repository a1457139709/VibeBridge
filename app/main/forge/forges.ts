import { ForgeId } from '../../shared/forge/forge';
import { createGithub } from './github/forge';
import type { Forge } from './forge';

export type Forges = Record<ForgeId, Forge>;
export const createForges = (): Forges => ({ github: createGithub() });
export const defaultForge: ForgeId = ForgeId.github;
