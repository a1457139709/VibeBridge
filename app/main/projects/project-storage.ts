import { encodeMessage } from '#packages/localization/messages';
import { z } from 'zod';
import type { Database, SqlStatement, StorageFormat } from '#packages/persistence/index';
import { parseProjectDataRow, type StoredProject } from '#packages/projects/stored-project';

export interface ProjectRecord extends StoredProject {
  directory: string;
}

export const projectsFormat: StorageFormat = {
  definition: `
  -- Earlier versions stored each project's layout in projects.layout: that column is dropped, not converted.
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE);
  CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), active_project TEXT);`,
  droppedColumns: [{ table: 'projects', column: 'layout' }],
};

const projectRowSchema = z.object({ id: z.string(), name: z.string(), directory: z.string() });

export async function readProjects(database: Database): Promise<ProjectRecord[]> {
  const rows = await database.read('SELECT * FROM projects ORDER BY rowid');
  return rows.map(row =>
    parseProjectDataRow(projectRowSchema, row, {
      database,
      table: 'projects',
      project: { id: String(row.id), name: String(row.name) },
    }),
  );
}

export async function readActiveProjectId(database: Database): Promise<string | null> {
  const [workspace] = await database.read('SELECT active_project FROM workspace WHERE id=1');
  const parsedActiveProjectId = z
    .string()
    .nullable()
    .safeParse(workspace?.active_project ?? null);
  if (!parsedActiveProjectId.success)
    throw new Error(encodeMessage('workspaceDataInvalid', { file: database.file, field: 'workspace.active_project' }));
  return parsedActiveProjectId.data;
}

export function buildSaveProjectStatement(project: ProjectRecord): SqlStatement {
  return {
    sql: 'INSERT INTO projects VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, directory=excluded.directory',
    parameters: [project.id, project.name, project.directory],
  };
}

export function buildDeleteProjectStatement(projectId: string): SqlStatement {
  return { sql: 'DELETE FROM projects WHERE id=?', parameters: [projectId] };
}

export function buildSaveActiveProjectStatement(projectId: string | null): SqlStatement {
  return {
    sql: 'INSERT INTO workspace (id, active_project) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET active_project=excluded.active_project',
    parameters: [projectId],
  };
}
