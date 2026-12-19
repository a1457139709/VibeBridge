import type { RepositoryReference } from '../../packages/forge/contract';
import type { Database, SqlStatement, StorageFormat, StoredProject } from '../../packages/persistence/main';
import { parseStoredRow } from '../../packages/persistence/main';
import { storedRepositorySchema, toRepositoryReference } from '../../packages/forge/main';

export const repositoryBindingsFormat: StorageFormat = {
  definition: `
  CREATE TABLE IF NOT EXISTS bound_repositories (project_id TEXT PRIMARY KEY REFERENCES projects(id), forge TEXT NOT NULL, host TEXT NOT NULL,
    repository_id TEXT NOT NULL, path TEXT NOT NULL);
  -- Bindings stored without the repository's ID cannot name it: their projects are bound again
  -- (docs/adr/0006-forges-sit-behind-an-interface.md).
  DROP TABLE IF EXISTS repository_bindings;`,
};

export async function readRepositoryBindings(
  database: Database,
  projects: StoredProject[],
): Promise<Map<string, RepositoryReference>> {
  const bindings = new Map<string, RepositoryReference>();
  for (const stored of await database.read('SELECT * FROM bound_repositories ORDER BY rowid')) {
    const project = projects.find(({ id }) => id === stored.project_id);
    if (!project) throw new Error(`Repository binding of project ${String(stored.project_id)} names no stored project`);
    const row = parseStoredRow(storedRepositorySchema, stored, { database, table: 'bound_repositories', project });
    bindings.set(project.id, toRepositoryReference(row));
  }
  return bindings;
}

export const buildSaveRepositoryBindingStatement = (
  projectId: string,
  repository: RepositoryReference,
): SqlStatement => ({
  sql: `INSERT INTO bound_repositories VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET forge=excluded.forge,
    host=excluded.host, repository_id=excluded.repository_id, path=excluded.path`,
  parameters: [projectId, repository.forge, repository.host, repository.id, repository.path],
});

export const buildDeleteRepositoryBindingStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM bound_repositories WHERE project_id=?',
  parameters: [projectId],
});
