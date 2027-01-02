import { z } from 'zod';
import type { Database } from '#packages/persistence/index';
import { encodeMessage } from '#packages/localization/messages';

export interface StoredProject {
  id: string;
  name: string;
}

interface ProjectDataSource {
  database: Pick<Database, 'file'>;
  table: string;
  project: StoredProject;
}

export function createProjectDataError(file: string, project: StoredProject, field: string) {
  return new Error(encodeMessage('projectDataInvalid', { file, field, id: project.id, name: project.name }));
}

export function parseProjectDataRow<Row>(
  schema: z.ZodType<Row>,
  storedRow: Record<string, unknown>,
  { database, table, project }: ProjectDataSource,
) {
  const parsedRow = schema.safeParse(storedRow);
  if (!parsedRow.success)
    throw createProjectDataError(database.file, project, `${table}.${String(parsedRow.error.issues[0]?.path[0])}`);
  return parsedRow.data;
}
