import { encodeMessage } from '#packages/localization/messages';
import { z } from 'zod';
import type { Database, SqlStatement, StorageFormat } from '#packages/persistence/index';
import { sidebars, sidebarPreferencesSchema, Sidebar, type SidebarPreferences } from './sidebar-preferences';

export const sidebarPreferencesFormat: StorageFormat = {
  definition: `
  -- Earlier versions stored the Project Navigation preferences in workspace.navigation: that column is dropped, not converted.
  CREATE TABLE IF NOT EXISTS project_navigation (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS forge_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);`,
  droppedColumns: [{ table: 'workspace', column: 'navigation' }],
};

const tablesBySidebar: Record<Sidebar, string> = {
  navigation: 'project_navigation',
  forgeSidebar: 'forge_sidebar',
};

async function readSidebar(database: Database, sidebar: Sidebar): Promise<SidebarPreferences> {
  const table = tablesBySidebar[sidebar];
  const [row] = await database.read(`SELECT preferences FROM ${table} WHERE id=1`);
  if (!row) return sidebars[sidebar].defaults;
  try {
    return sidebarPreferencesSchema.parse(JSON.parse(z.string().parse(row.preferences)));
  } catch {
    throw new Error(encodeMessage('sidebarDataInvalid', { file: database.file, field: table }));
  }
}

export async function readSidebarPreferences(database: Database): Promise<Record<Sidebar, SidebarPreferences>> {
  return {
    navigation: await readSidebar(database, Sidebar.navigation),
    forgeSidebar: await readSidebar(database, Sidebar.forgeSidebar),
  };
}

export function buildSaveSidebarStatement(sidebar: Sidebar, preferences: SidebarPreferences): SqlStatement {
  return {
    sql: `INSERT INTO ${tablesBySidebar[sidebar]} VALUES (1,?) ON CONFLICT(id) DO UPDATE SET preferences=excluded.preferences`,
    parameters: [JSON.stringify(preferences)],
  };
}
