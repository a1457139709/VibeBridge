import type { ForgeResult, RepositoryChoices } from '#packages/forge/domain';
import type { ShownDetail } from './detail';
import type { ForgeLists } from './forge-lists';

export type ShownRepositoryChoices = ForgeResult<RepositoryChoices> | null;

export type ForgeSidebarEvent =
  | { kind: 'forgeLists'; projectId: string; lists: ForgeLists }
  | { kind: 'repositoryChoices'; projectId: string; choices: ShownRepositoryChoices }
  | { kind: 'forgeDetail'; projectId: string; detail: ShownDetail };
