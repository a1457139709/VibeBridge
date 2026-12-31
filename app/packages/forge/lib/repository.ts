import { z } from 'zod';
import { forgeIdSchema, type ForgeId } from './forge-id';
import type { ForgeResult } from './forge-result';

export interface RepositoryReference {
  forgeId: ForgeId;
  host: string;
  id: string;
  path: string;
}
export const repositoryReferenceSchema = z.object({
  forgeId: forgeIdSchema,
  host: z.string().min(1),
  id: z.string().min(1),
  path: z.string().min(1),
});
export const isSameRepository = (a: RepositoryReference | null, b: RepositoryReference | null) =>
  a === b || (!!a && !!b && a.forgeId === b.forgeId && a.host === b.host && a.id === b.id);

export const findOriginElsewhereThanBinding = (
  boundRepository: RepositoryReference | null,
  choices: ForgeResult<RepositoryChoices> | null | undefined,
) =>
  boundRepository && choices?.ok && choices.value.origin && !isSameRepository(choices.value.origin, boundRepository)
    ? choices.value.origin
    : null;

export interface RepositoryChoices {
  account: string;
  repositories: RepositoryReference[];
  origin: RepositoryReference | null;
}
