import type { Project } from '../../shared/model';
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
  async readStoredContent(projects: Project[]) {
    return { bindings: await this.readBindings(projects) };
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
}
