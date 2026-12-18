import { encodeMessage } from '../../shared/messages';
import { z } from 'zod';
import { sidebars, sidebarPreferencesSchema, Sidebar, type SidebarPreferences } from '../../shared/model';
import type { Database, StorageFormat } from './database';

export const forgeSidebarFormat: StorageFormat = {
  definition:
    'CREATE TABLE IF NOT EXISTS forge_sidebar (id INTEGER PRIMARY KEY CHECK(id=1), preferences TEXT NOT NULL);',
};
const sidebarStorage: Record<Sidebar, { read: string; write: string; location: string }> = {
  navigation: {
    location: 'navigation',
    read: 'SELECT navigation AS preferences FROM workspace WHERE id=1',
    write:
      'INSERT INTO workspace (id, navigation) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET navigation=excluded.navigation',
  },
  forgeSidebar: {
    location: 'forge_sidebar',
    read: 'SELECT preferences FROM forge_sidebar WHERE id=1',
    write: 'INSERT INTO forge_sidebar VALUES (1,?) ON CONFLICT(id) DO UPDATE SET preferences=excluded.preferences',
  },
};

export type StoredContent = Record<Sidebar, SidebarPreferences>;

export class ProjectStore {
  constructor(private database: Database) {}
  private async readSidebar(sidebar: Sidebar): Promise<SidebarPreferences> {
    const { read, location: field } = sidebarStorage[sidebar];
    const [row] = await this.database.read(read);
    const stored = row?.preferences;
    if (stored === null || stored === undefined) return sidebars[sidebar].defaults;
    try {
      return sidebarPreferencesSchema.parse(JSON.parse(z.string().parse(stored)));
    } catch {
      throw new Error(encodeMessage('sidebarDataInvalid', { file: this.database.file, field }));
    }
  }
  async readStoredContent(): Promise<StoredContent> {
    return {
      navigation: await this.readSidebar(Sidebar.navigation),
      forgeSidebar: await this.readSidebar(Sidebar.forgeSidebar),
    };
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.database.write([{ sql: sidebarStorage[sidebar].write, parameters: [JSON.stringify(preferences)] }]);
  }
}
