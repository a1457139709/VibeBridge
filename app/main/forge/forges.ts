import { ForgeId } from '../../shared/forge/forge';
import { createGithub } from './github/forge';
import type { Forge } from './forge';

export const createForges = (): Record<ForgeId, Forge> => ({ github: createGithub() });
export const defaultForge: ForgeId = ForgeId.github;
