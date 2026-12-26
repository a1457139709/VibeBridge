import { encodeMessage } from '../../shared/messages';
import { sidebars, sidebarPreferencesSchema, type Sidebar, type SidebarPreferences } from '../../shared/model';
import type { Database } from '../persistence/database';
import { buildSaveSidebarStatement, readSidebarPreferences } from './sidebar-storage';

export class Sidebars {
  private constructor(
    private database: Database,
    private preferencesBySidebar: Record<Sidebar, SidebarPreferences>,
  ) {}
  static async open(database: Database) {
    return new Sidebars(database, await readSidebarPreferences(database));
  }
  get currentPreferences(): Record<Sidebar, SidebarPreferences> {
    return this.preferencesBySidebar;
  }
  async savePreferences(sidebar: Sidebar, preferences: SidebarPreferences) {
    const { minWidth, invalidMessageId } = sidebars[sidebar];
    const parsed = sidebarPreferencesSchema.safeParse(preferences);
    if (!parsed.success) throw new Error(encodeMessage(invalidMessageId));
    const validPreferences = { ...parsed.data, width: Math.max(minWidth, parsed.data.width) };
    await this.database.write([buildSaveSidebarStatement(sidebar, validPreferences)]);
    this.preferencesBySidebar[sidebar] = validPreferences;
  }
}
