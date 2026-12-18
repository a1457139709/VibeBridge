import type { RepositoryReference } from '../../shared/forge/forge';
import type { Database, SqlStatement, StorageFormat, StoredProject } from '../persistence/database';
import { parseStoredRow } from '../persistence/database';
import { storedRepositorySchema, toRepositoryReference } from '../forge/stored-repository';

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
): Promise<Record<string, RepositoryReference>> {
  const projectsById = new Map(projects.map((project): [string, StoredProject] => [project.id, project]));
  const bindings: Record<string, RepositoryReference> = {};
  for (const stored of await database.read('SELECT * FROM bound_repositories ORDER BY rowid')) {
    const project = projectsById.get(String(stored.project_id));
    if (!project) continue;
    const source = {
      file: database.file,
      table: 'bound_repositories',
      project,
    };
    bindings[project.id] = toRepositoryReference(parseStoredRow(storedRepositorySchema, stored, source));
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
