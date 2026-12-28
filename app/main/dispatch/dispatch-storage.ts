import { z } from 'zod';
import type { RepositoryReference } from '#packages/forge/domain';
import { dispatchableTypeSchema, type DispatchableType } from '#shared/dispatch/dispatch-declarations';
import type { Database, SqlStatement, StorageFormat } from '#packages/persistence/index';
import { parseProjectDataRow, type StoredProject } from '../projects/project-data';
import { storedRepositorySchema, toRepositoryReference } from '#packages/forge/stored-repository';

export interface DispatchRecord {
  projectId: string;
  repository: RepositoryReference;
  issueNumber: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  text: string;
  sessionId: string;
}

export const dispatchRecordsFormat: StorageFormat = {
  definition: `
  -- Dispatch Records with the skill dispatched. Records earlier versions stored without the skill, in \`dispatches\`,
  -- cannot show it: that table is dropped, and nothing else with it. This table has no foreign key because an earlier
  -- version deletes projects without knowing it: its rows are read only for projects that exist.
  CREATE TABLE IF NOT EXISTS dispatches_with_skill (project_id TEXT NOT NULL, forge TEXT NOT NULL, host TEXT NOT NULL,
    repository_id TEXT NOT NULL, path TEXT NOT NULL, issue INTEGER NOT NULL, dispatched_at TEXT NOT NULL, agent TEXT NOT NULL,
    skill TEXT NOT NULL, text TEXT NOT NULL, session_id TEXT NOT NULL);
  DROP TABLE IF EXISTS dispatches;
  -- Dispatches stored without the repository's ID cannot name it (docs/adr/0006-forges-sit-behind-an-interface.md).
  DROP TABLE IF EXISTS dispatch_records;`,
};

const dispatchRowSchema = z.object({
  issue: z.number(),
  dispatched_at: z.string(),
  skill: z.string(),
  text: z.string(),
  session_id: z.string(),
  ...storedRepositorySchema.shape,
  agent: dispatchableTypeSchema,
});

export async function readDispatchRecords(database: Database, projects: StoredProject[]): Promise<DispatchRecord[]> {
  const rows = await database.read('SELECT * FROM dispatches_with_skill ORDER BY rowid');
  return rows.flatMap(storedRow => {
    const project = projects.find(({ id }) => id === storedRow.project_id);
    if (!project) return [];
    const row = parseProjectDataRow(dispatchRowSchema, storedRow, {
      database,
      table: 'dispatches_with_skill',
      project,
    });
    return [
      {
        projectId: project.id,
        repository: toRepositoryReference(row),
        issueNumber: row.issue,
        dispatchedAt: row.dispatched_at,
        panelType: row.agent,
        skill: row.skill,
        text: row.text,
        sessionId: row.session_id,
      },
    ];
  });
}

export function buildAppendDispatchRecordStatement(record: DispatchRecord): SqlStatement {
  const { forgeId, host, id: repositoryId, path } = record.repository;
  return {
    sql: 'INSERT INTO dispatches_with_skill VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    parameters: [
      record.projectId,
      forgeId,
      host,
      repositoryId,
      path,
      record.issueNumber,
      record.dispatchedAt,
      record.panelType,
      record.skill,
      record.text,
      record.sessionId,
    ],
  };
}

export const buildDeleteProjectDispatchRecordsStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM dispatches_with_skill WHERE project_id=?',
  parameters: [projectId],
});
