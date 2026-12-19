import { encodeMessage } from '../../packages/localization/messages';
import { z } from 'zod';
import { type Panel, type Project } from '../../shared/model';
import { parseLayout } from '../../packages/layout/contract';
import { panelTypeSchema } from '../../packages/panel-types/contract';
import {
  createProjectDataError,
  parseStoredRow,
  type Database,
  type SqlStatement,
  type StorageFormat,
  type StoredRow,
} from '../../packages/persistence/main';

export const projectsFormat: StorageFormat = {
  definition: `
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, layout TEXT);
  CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), agent TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), active_project TEXT);`,
};

const projectRowSchema = z.object({ id: z.string(), name: z.string(), directory: z.string(), layout: z.unknown() });
const panelRowSchema = z.object({ id: z.string(), agent: panelTypeSchema });

async function readProject(database: Database, row: StoredRow): Promise<Project> {
  const source = { database, table: 'projects', project: { id: String(row.id), name: String(row.name) } };
  const { id, name, directory, layout: storedLayout } = parseStoredRow(projectRowSchema, row, source);
  const project = { id, name };
  const residentPanels = (
    await database.read('SELECT id, agent FROM panels WHERE project_id=? ORDER BY position', [id])
  ).map((stored): Panel => {
    const panel = parseStoredRow(panelRowSchema, stored, { database, table: 'panels', project });
    return { id: panel.id, type: panel.agent };
  });
  let layout;
  try {
    layout = parseLayout(JSON.parse(z.string().parse(storedLayout)), residentPanels);
  } catch {
    throw createProjectDataError(database.file, project, 'layout');
  }
  return { id, name, directory, layout, residentPanels };
}

export async function readProjects(database: Database): Promise<Project[]> {
  const projects: Project[] = [];
  for (const row of await database.read('SELECT * FROM projects ORDER BY rowid'))
    projects.push(await readProject(database, row));
  return projects;
}

export async function readActiveProjectId(database: Database): Promise<string | null> {
  const [workspace] = await database.read('SELECT active_project FROM workspace WHERE id=1');
  const activeProject = z
    .string()
    .nullable()
    .safeParse(workspace?.active_project ?? null);
  if (!activeProject.success)
    throw new Error(encodeMessage('workspaceDataInvalid', { file: database.file, field: 'workspace.active_project' }));
  return activeProject.data;
}

export function buildDeleteProjectPanelsStatement(projectId: string): SqlStatement {
  return { sql: 'DELETE FROM panels WHERE project_id=?', parameters: [projectId] };
}

export function buildSaveProjectStatements(project: Project): SqlStatement[] {
  return [
    {
      sql: 'INSERT INTO projects VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, directory=excluded.directory, layout=excluded.layout',
      parameters: [project.id, project.name, project.directory, JSON.stringify(project.layout)],
    },
    buildDeleteProjectPanelsStatement(project.id),
    ...project.residentPanels.map((panel, position) => ({
      sql: 'INSERT INTO panels VALUES (?,?,?,?)',
      parameters: [panel.id, project.id, panel.type, position],
    })),
  ];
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
