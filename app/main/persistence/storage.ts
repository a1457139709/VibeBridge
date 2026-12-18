import { encodeMessage } from '../../shared/messages';
import { z } from 'zod';
import { sidebars, sidebarPreferencesSchema, Sidebar, type SidebarPreferences, type Project } from '../../shared/model';
import { dispatchableTypeSchema } from '../../shared/panel-types';
import { forgeIdSchema, type RepositoryReference } from '../../shared/forge/forge';
import type { DispatchRecord } from '../dispatch';
import { parseStoredRow, type Database, type SqlStatement, type StorageFormat, type StoredProject } from './database';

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
const filledSchema = z.string().min(1);
const repositoryRowSchema = z.object({
  forge: forgeIdSchema,
  host: filledSchema,
  repository_id: filledSchema,
  path: filledSchema,
});
const dispatchRowSchema = z.object({
  issue: z.number(),
  dispatched_at: z.string(),
  skill: z.string(),
  text: z.string(),
  session_id: z.string(),
  ...repositoryRowSchema.shape,
  agent: dispatchableTypeSchema,
});

const toRepositoryReference = (row: z.infer<typeof repositoryRowSchema>): RepositoryReference => ({
  forge: row.forge,
  host: row.host,
  id: row.repository_id,
  path: row.path,
});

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
  dispatches: DispatchRecord[];
}

export const buildDeleteRepositoryBindingStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM bound_repositories WHERE project_id=?',
  parameters: [projectId],
});

export const buildDeleteDispatchRecordsStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM dispatches_with_skill WHERE project_id=?',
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
        bindings[project.id] = toRepositoryReference(parseStoredRow(repositoryRowSchema, row, source));
      }
    }
    return bindings;
  }
  private async readDispatchRecords(projects: Project[]): Promise<DispatchRecord[]> {
    const projectsById = new Map(projects.map((project): [string, StoredProject] => [project.id, project]));
    const rows = await this.database.read('SELECT * FROM dispatches_with_skill ORDER BY rowid');
    return rows.flatMap(stored => {
      const project = projectsById.get(String(stored.project_id));
      if (!project) return [];
      const source = { file: this.database.file, table: 'dispatches_with_skill', project };
      const row = parseStoredRow(dispatchRowSchema, stored, source);
      return [
        {
          projectId: project.id,
          repository: toRepositoryReference(row),
          issue: row.issue,
          dispatchedAt: row.dispatched_at,
          panelType: row.agent,
          skill: row.skill,
          text: row.text,
          sessionId: row.session_id,
        },
      ];
    });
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
      dispatches: await this.readDispatchRecords(projects),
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
  appendDispatchRecord(record: DispatchRecord) {
    const { forge, host, id: repositoryId, path } = record.repository;
    return this.database.write([
      {
        sql: 'INSERT INTO dispatches_with_skill VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        parameters: [
          record.projectId,
          forge,
          host,
          repositoryId,
          path,
          record.issue,
          record.dispatchedAt,
          record.panelType,
          record.skill,
          record.text,
          record.sessionId,
        ],
      },
    ]);
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.database.write([{ sql: sidebarStorage[sidebar].write, parameters: [JSON.stringify(preferences)] }]);
  }
}
