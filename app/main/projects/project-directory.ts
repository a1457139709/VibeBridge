import { realpath, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { DirectoryInspection } from '#shared/model';
import type { ProjectRecord } from './project-storage';

export async function inspectDirectory(path: string, projects: ProjectRecord[]): Promise<DirectoryInspection> {
  let directory: string;
  try {
    directory = await realpath(path);
    if (!(await stat(directory)).isDirectory()) return { ok: false, problem: { kind: 'notDirectory' } };
  } catch {
    return { ok: false, problem: { kind: 'missing' } };
  }
  const existingProject = projects.find(project => project.directory === directory);
  if (existingProject)
    return {
      ok: false,
      problem: { kind: 'duplicate', projectId: existingProject.id, projectName: existingProject.name },
    };
  return { ok: true, directory, name: basename(directory) };
}
