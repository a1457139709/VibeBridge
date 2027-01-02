import { z } from 'zod';
import { arrangePanels, parseLayout, type DefaultLayout, type Layout } from './layout';
import type { Panel } from './panel';
import { panelTypeSchema } from '#packages/panel-types/index';
import type { Database, SqlStatement, StorageFormat } from '#packages/persistence/index';
import { createProjectDataError, parseProjectDataRow, type StoredProject } from '#packages/projects/stored-project';

export interface StoredPanels {
  residentPanels: Panel[];
  layout: Layout | null;
}

export const panelsFormat: StorageFormat = {
  definition: `
  CREATE TABLE IF NOT EXISTS panels (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), agent TEXT NOT NULL, position INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS panel_layouts (project_id TEXT PRIMARY KEY REFERENCES projects(id), layout TEXT NOT NULL);`,
};

const panelRowSchema = z.object({ id: z.string(), agent: panelTypeSchema });

async function readResidentPanels(database: Database, project: StoredProject): Promise<Panel[]> {
  const rows = await database.read('SELECT id, agent FROM panels WHERE project_id=? ORDER BY position', [project.id]);
  return rows.map(row => {
    const { id, agent } = parseProjectDataRow(panelRowSchema, row, { database, table: 'panels', project });
    return { id, type: agent };
  });
}

export async function readStoredPanels(
  database: Database,
  project: StoredProject,
  defaultLayout: DefaultLayout,
): Promise<StoredPanels> {
  const residentPanels = await readResidentPanels(database, project);
  const [layoutRow] = await database.read('SELECT layout FROM panel_layouts WHERE project_id=?', [project.id]);
  if (!layoutRow) {
    const panelIds = residentPanels.map(panel => panel.id);
    return { residentPanels, layout: arrangePanels(panelIds, defaultLayout) };
  }
  try {
    return { residentPanels, layout: parseLayout(JSON.parse(z.string().parse(layoutRow.layout)), residentPanels) };
  } catch {
    throw createProjectDataError(database.file, project, 'panel_layouts.layout');
  }
}

const buildDeleteResidentPanelsStatement = (projectId: string): SqlStatement => ({
  sql: 'DELETE FROM panels WHERE project_id=?',
  parameters: [projectId],
});

export function buildSavePanelsStatements(projectId: string, { residentPanels, layout }: StoredPanels): SqlStatement[] {
  return [
    buildDeleteResidentPanelsStatement(projectId),
    ...residentPanels.map((panel, position) => ({
      sql: 'INSERT INTO panels VALUES (?,?,?,?)',
      parameters: [panel.id, projectId, panel.type, position],
    })),
    {
      sql: 'INSERT INTO panel_layouts VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET layout=excluded.layout',
      parameters: [projectId, JSON.stringify(layout)],
    },
  ];
}

export function buildDeletePanelsStatements(projectId: string): SqlStatement[] {
  return [
    { sql: 'DELETE FROM panel_layouts WHERE project_id=?', parameters: [projectId] },
    buildDeleteResidentPanelsStatement(projectId),
  ];
}
