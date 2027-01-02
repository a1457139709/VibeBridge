import type { RepositoryReference } from '#packages/forge/domain';
import type { Database, SqlStatement, StorageFormat } from '#packages/persistence/index';
import { parseProjectDataRow, type StoredProject } from '#packages/projects/stored-project';
import { storedRepositorySchema, toRepositoryReference } from '#packages/forge/stored-repository';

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
  const bindingsByProject = new Map<string, RepositoryReference>();
  for (const storedRow of await database.read('SELECT * FROM bound_repositories ORDER BY rowid')) {
    const project = projects.find(({ id }) => id === storedRow.project_id);
    if (!project)
      throw new Error(`Repository binding of project ${String(storedRow.project_id)} names no stored project`);
    const row = parseProjectDataRow(storedRepositorySchema, storedRow, {
      database,
      table: 'bound_repositories',
      project,
    });
    bindingsByProject.set(project.id, toRepositoryReference(row));
  }
  return bindingsByProject;
}

export const buildSaveRepositoryBindingStatement = (
  projectId: string,
  repository: RepositoryReference,
): SqlStatement => ({
  sql: `INSERT INTO bound_repositories VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET forge=excluded.forge,
    host=excluded.host, repository_id=excluded.repository_id, path=excluded.path`,
  parameters: [projectId, repository.forgeId, repository.host, repository.id, repository.path],
});

export const buildDeleteRepositoryBindingStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM bound_repositories WHERE project_id=?',
  parameters: [projectId],
});
