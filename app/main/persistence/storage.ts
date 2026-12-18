import { encodeMessage } from '../../shared/messages';
import { z } from 'zod';
import { sidebars, sidebarPreferencesSchema, Sidebar, type SidebarPreferences, type Project } from '../../shared/model';
import type { RepositoryReference } from '../../shared/forge/forge';
import { storedRepositorySchema, toRepositoryReference } from '../forge/stored-repository';
import { parseStoredRow, type Database, type SqlStatement, type StorageFormat } from './database';

export const repositoryBindingsFormat: StorageFormat = {
  definition: `
  CREATE TABLE IF NOT EXISTS bound_repositories (project_id TEXT PRIMARY KEY REFERENCES projects(id), forge TEXT NOT NULL, host TEXT NOT NULL,
    repository_id TEXT NOT NULL, path TEXT NOT NULL);
  -- Bindings stored without the repository's ID cannot name it: their projects are bound again
  -- (docs/adr/0006-forges-sit-behind-an-interface.md).
  DROP TABLE IF EXISTS repository_bindings;`,
};
export const forgeSidebarFormat: StorageFormat = {
  definition:
    'CREATE TABLE IF NOT EXISTS forge_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);',
};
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
  bindings: Record<string, RepositoryReference>;
}

export const buildDeleteRepositoryBindingStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM bound_repositories WHERE project_id=?',
  parameters: [projectId],
});

export class ProjectStore {
  constructor(private database: Database) {}
  private async readBindings(projects: Project[]) {
    const bindings: Record<string, RepositoryReference> = {};
    for (const project of projects) {
      const [row] = await this.database.read('SELECT * FROM bound_repositories WHERE project_id=?', [project.id]);
      if (row) {
        const source = { file: this.database.file, table: 'bound_repositories', project };
        bindings[project.id] = toRepositoryReference(parseStoredRow(storedRepositorySchema, row, source));
      }
    }
    return bindings;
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
  async readStoredContent(projects: Project[]): Promise<StoredContent> {
    return {
      bindings: await this.readBindings(projects),
      navigation: await this.readSidebar(Sidebar.navigation),
      forgeSidebar: await this.readSidebar(Sidebar.forgeSidebar),
    };
  }
  saveRepositoryBinding(projectId: string, repository: RepositoryReference) {
    return this.database.write([
      {
        sql: `INSERT INTO bound_repositories VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET forge=excluded.forge, host=excluded.host,
    repository_id=excluded.repository_id, path=excluded.path`,
        parameters: [projectId, repository.forge, repository.host, repository.id, repository.path],
      },
    ]);
  }
  deleteRepositoryBinding(projectId: string) {
    return this.database.write([buildDeleteRepositoryBindingStatement(projectId)]);
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.database.write([{ sql: sidebarStorage[sidebar].write, parameters: [JSON.stringify(preferences)] }]);
  }
}
