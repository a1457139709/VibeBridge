import type { SqlStatement } from './storage-protocol';

export interface PendingWrite {
  statements: SqlStatement[];
  applyToMemory(): void;
}
