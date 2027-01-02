import { encodeMessage, type MessageId } from '#packages/localization/messages';
import type { Database } from '#packages/persistence/index';
import { sidebars, sidebarPreferencesSchema, type Sidebar, type SidebarPreferences } from './sidebar-preferences';
import { buildSaveSidebarStatement, readSidebarPreferences } from './sidebar-storage';

const invalidMessageIdsBySidebar = {
  navigation: 'navigationInvalid',
  forgeSidebar: 'forgeSidebarInvalid',
} as const satisfies Record<Sidebar, MessageId>;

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
    const parsed = sidebarPreferencesSchema.safeParse(preferences);
    if (!parsed.success) throw new Error(encodeMessage(invalidMessageIdsBySidebar[sidebar]));
    const validPreferences = { ...parsed.data, width: Math.max(sidebars[sidebar].minWidth, parsed.data.width) };
    await this.database.write([buildSaveSidebarStatement(sidebar, validPreferences)]);
    this.preferencesBySidebar[sidebar] = validPreferences;
  }
}
