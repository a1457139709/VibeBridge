import { encodeMessage } from '../../shared/messages';
import { join } from 'node:path';
import { z } from 'zod';
import {
  sidebars,
  sidebarPreferencesSchema,
  parseLayout,
  Sidebar,
  type SidebarPreferences,
  type Panel,
  type Project,
} from '../../shared/model';
import { panelTypeSchema } from '../../shared/panel-types';
import { buildDeleteProjectDispatchRecordsStatement, dispatchRecordsFormat } from '../dispatch-storage';
import {
  buildDeleteRepositoryBindingStatement,
  repositoryBindingsFormat,
} from '../projects/repository-binding-storage';
import {
  createProjectDataError,
  Database,
  parseStoredRow,
  type SqlStatement,
  type StorageFormat,
  type StoredRow,
} from './database';

const projectsFormat: StorageFormat = {
  definition: `
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, layout TEXT);
  CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), agent TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), active_project TEXT, navigation TEXT);`,
};
const forgeSidebarFormat: StorageFormat = {
  definition:
    'CREATE TABLE IF NOT EXISTS forge_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);',
};
const storageFormats = [projectsFormat, repositoryBindingsFormat, forgeSidebarFormat, dispatchRecordsFormat];

const projectRowSchema = z.object({ id: z.string(), name: z.string(), directory: z.string(), layout: z.unknown() });
const panelRowSchema = z.object({ id: z.string(), agent: panelTypeSchema });
const sidebarStorage: Record<Sidebar, { read: string; write: string; location: string }> = {
  navigation: {
    location: 'navigation',
    read: 'SELECT navigation AS preferences FROM workspace WHERE id=1',
    write:
      'INSERT INTO workspace (id, navigation) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET navigation=excluded.navigation',
  },
  forgeSidebar: {
    location: 'forge_sidebar',
    read: 'SELECT preferences FROM forge_sidebar WHERE id=1',
    write: 'INSERT INTO forge_sidebar VALUES (1,?) ON CONFLICT(id) DO UPDATE SET preferences=excluded.preferences',
  },
};

export interface StoredContent extends Record<Sidebar, SidebarPreferences> {
  projects: Project[];
  activeProjectId: string | null;
}

const buildActiveProjectStatement = (projectId: string | null): SqlStatement => ({
  sql: 'INSERT INTO workspace (id, active_project) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET active_project=excluded.active_project',
  parameters: [projectId],
});

export class ProjectStore {
  private constructor(readonly database: Database) {}
  static async open(directory: string) {
    return new ProjectStore(await Database.open(join(directory, 'projects.sqlite'), storageFormats));
  }
  private async readProject(row: StoredRow): Promise<Project> {
    const { file } = this.database;
    const source = { file, table: 'projects', project: { id: String(row.id), name: String(row.name) } };
    const { id, name, directory, layout: storedLayout } = parseStoredRow(projectRowSchema, row, source);
    const project = { id, name };
    const residentPanels = (
      await this.database.read('SELECT id, agent FROM panels WHERE project_id=? ORDER BY position', [id])
    ).map((stored): Panel => {
      const panel = parseStoredRow(panelRowSchema, stored, { file, table: 'panels', project });
      return { id: panel.id, type: panel.agent };
    });
    let layout;
    try {
      layout = parseLayout(JSON.parse(z.string().parse(storedLayout)), residentPanels);
    } catch {
      throw createProjectDataError(file, project, 'layout');
    }
    return { id, name, directory, layout, residentPanels };
  }
  private async readSidebar(sidebar: Sidebar): Promise<SidebarPreferences> {
    const { read, location: field } = sidebarStorage[sidebar];
    const [row] = await this.database.read(read);
    const stored = row?.preferences;
    if (stored === null || stored === undefined) return sidebars[sidebar].defaults;
    try {
      return sidebarPreferencesSchema.parse(JSON.parse(z.string().parse(stored)));
    } catch {
      throw new Error(encodeMessage('sidebarDataInvalid', { file: this.database.file, field }));
    }
  }
  async readStoredContent(): Promise<StoredContent> {
    const [workspace] = await this.database.read('SELECT active_project FROM workspace WHERE id=1');
    const projects: Project[] = [];
    for (const row of await this.database.read('SELECT * FROM projects ORDER BY rowid'))
      projects.push(await this.readProject(row));
    const activeProject = z
      .string()
      .nullable()
      .safeParse(workspace?.active_project ?? null);
    if (!activeProject.success)
      throw new Error(
        encodeMessage('workspaceDataInvalid', { file: this.database.file, field: 'workspace.active_project' }),
      );
    return {
      projects,
      navigation: await this.readSidebar(Sidebar.navigation),
      forgeSidebar: await this.readSidebar(Sidebar.forgeSidebar),
      activeProjectId: activeProject.data,
    };
  }
  saveProject(project: Project) {
    return this.database.write([
      {
        sql: 'INSERT INTO projects VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, directory=excluded.directory, layout=excluded.layout',
        parameters: [project.id, project.name, project.directory, JSON.stringify(project.layout)],
      },
      { sql: 'DELETE FROM panels WHERE project_id=?', parameters: [project.id] },
      ...project.residentPanels.map((panel, position) => ({
        sql: 'INSERT INTO panels VALUES (?,?,?,?)',
        parameters: [panel.id, project.id, panel.type, position],
      })),
    ]);
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.database.write([{ sql: sidebarStorage[sidebar].write, parameters: [JSON.stringify(preferences)] }]);
  }
  deleteProject(id: string, nextActiveProjectId: string | null) {
    return this.database.write([
      { sql: 'DELETE FROM panels WHERE project_id=?', parameters: [id] },
      buildDeleteProjectDispatchRecordsStatement(id),
      buildDeleteRepositoryBindingStatement(id),
      { sql: 'DELETE FROM projects WHERE id=?', parameters: [id] },
      buildActiveProjectStatement(nextActiveProjectId),
    ]);
  }
  saveActiveProject(id: string) {
    return this.database.write([buildActiveProjectStatement(id)]);
  }
  close() {
    return this.database.close();
  }
}
