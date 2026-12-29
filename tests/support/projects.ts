import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Database } from '#packages/persistence/index';
import type { PendingWrite } from '../../app/main/projects/pending-write';
import { projectsFormat } from '../../app/main/projects/project-storage';
import { Projects } from '../../app/main/projects/projects';
import { testDirectory } from './directory';

export async function createProjectsFixture(context: TestContext) {
  const root = await realpath(await testDirectory(context, 'projects-interface'));
  const database = await Database.open(join(root, 'projects.sqlite'), [projectsFormat]);
  context.after(() => database.close());
  const projects = await Projects.open(database);
  const commitWrite = async (write: PendingWrite) => {
    await database.write(write.statements);
    write.applyToMemory();
  };
  const makeDirectory = async (name: string) => {
    const directory = join(root, name);
    await mkdir(directory);
    return directory;
  };
  return {
    root,
    database,
    projects,
    commitWrite,
    makeDirectory,
    reopenProjects: () => Projects.open(database),
    async createProject(name: string) {
      const creation = await projects.prepareCreation({ name, directory: await makeDirectory(name) });
      await commitWrite(creation);
      return projects.requireProject(creation.projectId);
    },
    refuseSaves: (table: 'projects' | 'workspace') =>
      database.write([
        {
          sql: `CREATE TRIGGER refuse_saves BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'save refused'); END`,
          parameters: [],
        },
      ]),
  };
}

export const summarizeProjects = ({ records, activeProjectId }: Projects) => ({
  records: [...records],
  activeProjectId,
});
