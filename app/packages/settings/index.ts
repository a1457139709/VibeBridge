export {
  buildDefaultSettings,
  buildSettingsPatch,
  findSettingsConflicts,
  findSettingsProblems,
  listDirtySettingsCategories,
  parseStoredSettings,
  settingsCategories,
  settingsPatchSchema,
  type Settings,
  type SettingsSaveResult,
} from './lib/settings';
export { Coexistence, coexistenceSchema, themeSchema } from './lib/appearance';
export type { SettingsCategory, SettingsProblem } from './lib/settings-problem';
