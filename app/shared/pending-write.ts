import type { SqlStatement } from '#packages/persistence/index';

export interface PendingWrite {
  statements: SqlStatement[];
  applyToMemory(): void;
}
