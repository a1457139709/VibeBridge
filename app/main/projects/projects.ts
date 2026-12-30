import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Database } from '#packages/persistence/index';
import { toDirectoryProblemMessage } from '#shared/directory-problem';
import { encodeMessage, encodeReference } from '#shared/messages';
import type { DirectoryInspection, ProjectEdit } from '#shared/model';
import { validateProjectName } from '#shared/project-name';
import type { PendingWrite } from '#shared/pending-write';
import {
  buildDeleteProjectStatement,
  buildSaveActiveProjectStatement,
  buildSaveProjectStatement,
  readActiveProjectId,
  readProjects,
  type ProjectRecord,
} from './project-storage';

export class Projects {
  private constructor(
    private database: Database,
    private currentRecords: readonly Readonly<ProjectRecord>[],
    private currentActiveProjectId: string | null,
  ) {}
  static async open(database: Database) {
    return new Projects(database, await readProjects(database), await readActiveProjectId(database));
  }
  get records() {
    return this.currentRecords;
  }
  get activeProjectId() {
    return this.currentActiveProjectId;
  }
  requireProject(projectId: string) {
    const project = this.currentRecords.find(({ id }) => id === projectId);
    if (!project) throw new Error(encodeMessage('projectMissing'));
    return project;
  }
  async inspectDirectory(path: string): Promise<DirectoryInspection> {
    let directory: string;
    try {
      directory = await realpath(path);
      if (!(await stat(directory)).isDirectory()) return { ok: false, problem: { kind: 'notDirectory' } };
    } catch {
      return { ok: false, problem: { kind: 'missing' } };
    }
    const existingProject = this.currentRecords.find(project => project.directory === directory);
    if (existingProject)
      return {
        ok: false,
        problem: { kind: 'duplicate', projectId: existingProject.id, projectName: existingProject.name },
      };
    return { ok: true, directory, name: basename(directory) };
  }
  async saveEdit(projectId: string, { name, directory }: ProjectEdit) {
    const project = this.requireProject(projectId);
    validateProjectName(name);
    const editedProject = {
      ...project,
      name: name.trim(),
      directory: await this.resolveEditedDirectory(project, directory),
    };
    const directoryChanged = editedProject.directory !== project.directory;
    if (!directoryChanged && editedProject.name === project.name) return { saved: false, directoryChanged };
    await this.database.write([buildSaveProjectStatement(editedProject)]);
    this.currentRecords = this.currentRecords.map(record => (record.id === projectId ? editedProject : record));
    return { saved: true, directoryChanged };
  }
  async saveActiveProject(projectId: string) {
    await this.database.write([buildSaveActiveProjectStatement(projectId)]);
    this.currentActiveProjectId = projectId;
  }
  private async resolveEditedDirectory(project: Readonly<ProjectRecord>, path: string) {
    const inspection = await this.inspectDirectory(path);
    if (inspection.ok) return inspection.directory;
    const { problem } = inspection;
    if (problem.kind === 'duplicate' && problem.projectId === project.id) return project.directory;
    throw new Error(encodeReference(toDirectoryProblemMessage(problem, 'edit')));
  }
  async prepareCreation({ name, directory }: ProjectEdit): Promise<PendingWrite & { projectId: string }> {
    validateProjectName(name);
    const inspection = await this.inspectDirectory(directory);
    if (!inspection.ok) throw new Error(encodeReference(toDirectoryProblemMessage(inspection.problem, 'create')));
    const project = { id: randomUUID(), name: name.trim(), directory: inspection.directory };
    return {
      projectId: project.id,
      statements: [buildSaveProjectStatement(project), buildSaveActiveProjectStatement(project.id)],
      applyToMemory: () => {
        this.currentRecords = [...this.currentRecords, project];
        this.currentActiveProjectId = project.id;
      },
    };
  }
  prepareDeletion(projectId: string): PendingWrite {
    const index = this.currentRecords.indexOf(this.requireProject(projectId));
    const neighbour = this.currentRecords[index + 1] ?? this.currentRecords[index - 1];
    const nextActiveProjectId =
      this.currentActiveProjectId === projectId ? (neighbour?.id ?? null) : this.currentActiveProjectId;
    return {
      statements: [buildSaveActiveProjectStatement(nextActiveProjectId), buildDeleteProjectStatement(projectId)],
      applyToMemory: () => {
        this.currentRecords = this.currentRecords.filter(({ id }) => id !== projectId);
        this.currentActiveProjectId = nextActiveProjectId;
      },
    };
  }
}
