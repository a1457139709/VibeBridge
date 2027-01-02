import { z } from 'zod';
import { encodeMessage } from '#packages/localization/messages';
import { languageSchema, Language } from '#packages/localization/index';
import {
  panelTypeDefinitions,
  buildPanelTypeRecord,
  panelTypeSchema,
  type LaunchCommand,
  type PanelType,
} from '#packages/panel-types/index';
import {
  buildDefaultSettingsByWorkflow,
  buildSettingsByWorkflowSchema,
  settingsByWorkflowPatchSchema,
  type SettingsByWorkflow,
} from '#packages/dispatch/domain';
import type { FieldProblem, SettingsCategory, SettingsProblem } from './settings-problem';
import {
  buildDefaultShortcuts,
  shortcutActionSchema,
  findShortcutConflicts,
  buildShortcutConflictMessage,
  findShortcutFormatError,
  ShortcutAction,
  type Shortcuts,
} from './shortcuts';
import {
  appearancePatchShape,
  appearanceSettingsCategory,
  buildAppearanceSchemaShape,
  buildDefaultAppearanceSettings,
  type AppearanceSettings,
} from './appearance';
import { catchWhenReading } from '#shared/schema-fields';

export interface Settings extends AppearanceSettings {
  language: Language;
  launchCommands: Record<PanelType, LaunchCommand>;
  shortcuts: Shortcuts;
  workflows: SettingsByWorkflow;
}

export const buildDefaultSettings = (): Settings => ({
  language: Language.en,
  ...buildDefaultAppearanceSettings(),
  shortcuts: buildDefaultShortcuts(),
  launchCommands: buildPanelTypeRecord(type => ({ command: panelTypeDefinitions[type].defaultCommand, args: [] })),
  workflows: buildDefaultSettingsByWorkflow(),
});

const buildCommandSchema = (type: PanelType) =>
  z
    .string({ error: encodeMessage('commandInvalid', { panelType: panelTypeDefinitions[type].name }) })
    .refine(command => command.trim(), { error: encodeMessage('commandRequired'), params: { code: 'required' } });
const argsSchema = z.array(z.string({ error: encodeMessage('argumentsInvalid') }), {
  error: encodeMessage('argumentsInvalid'),
});
const shortcutSchema = z
  .string({ error: encodeMessage('shortcutInvalid') })
  .refine(binding => !findShortcutFormatError(binding), { error: encodeMessage('shortcutInvalid') });

function buildSettingsSchema(reading: boolean) {
  const defaults = buildDefaultSettings();
  const buildFieldSchema = <T extends z.ZodType>(schema: T, fallback: z.output<T>) =>
    catchWhenReading(reading, schema, fallback);
  const buildObjectSchema = <T extends z.ZodRawShape>(shape: T, error: string) => z.looseObject(shape, { error });
  const buildLaunchCommandSchema = (type: PanelType) =>
    buildFieldSchema(
      buildObjectSchema(
        {
          command: buildFieldSchema(buildCommandSchema(type), defaults.launchCommands[type].command),
          args: buildFieldSchema(argsSchema, []),
        },
        encodeMessage('commandInvalid', { panelType: panelTypeDefinitions[type].name }),
      ),
      defaults.launchCommands[type],
    );
  const buildShortcutSettingSchema = (action: ShortcutAction) =>
    buildFieldSchema(shortcutSchema, defaults.shortcuts[action]);
  return z.looseObject(
    {
      language: buildFieldSchema(
        z.enum(languageSchema.options, { error: encodeMessage('languageInvalid') }),
        defaults.language,
      ),
      ...buildAppearanceSchemaShape(reading),
      launchCommands: buildFieldSchema(
        buildObjectSchema(buildPanelTypeRecord(buildLaunchCommandSchema), encodeMessage('settingsInvalid')),
        defaults.launchCommands,
      ),
      shortcuts: buildFieldSchema(
        buildObjectSchema(
          {
            previousProject: buildShortcutSettingSchema(ShortcutAction.previousProject),
            nextProject: buildShortcutSettingSchema(ShortcutAction.nextProject),
            previousPanel: buildShortcutSettingSchema(ShortcutAction.previousPanel),
            nextPanel: buildShortcutSettingSchema(ShortcutAction.nextPanel),
            maximizePanel: buildShortcutSettingSchema(ShortcutAction.maximizePanel),
            expandPanel: buildShortcutSettingSchema(ShortcutAction.expandPanel),
            addPanel: buildShortcutSettingSchema(ShortcutAction.addPanel),
            closePanel: buildShortcutSettingSchema(ShortcutAction.closePanel),
            settings: buildShortcutSettingSchema(ShortcutAction.settings),
            toggleForgeSidebar: buildShortcutSettingSchema(ShortcutAction.toggleForgeSidebar),
            openDispatchMenu: buildShortcutSettingSchema(ShortcutAction.openDispatchMenu),
            locateDispatchedPanel: buildShortcutSettingSchema(ShortcutAction.locateDispatchedPanel),
          } satisfies Record<ShortcutAction, z.ZodType>,
          encodeMessage('shortcutInvalid'),
        ),
        defaults.shortcuts,
      ),
      workflows: buildSettingsByWorkflowSchema(reading),
    },
    { error: encodeMessage('settingsCorrupt') },
  );
}
const readSchema = buildSettingsSchema(true);
const saveSchema = buildSettingsSchema(false);

export const settingsPatchSchema = z.looseObject({
  language: languageSchema.exactOptional(),
  ...appearancePatchShape,
  launchCommands: z
    .looseRecord(panelTypeSchema, z.looseObject({ command: z.string(), args: z.array(z.string()) }))
    .exactOptional(),
  shortcuts: z.looseRecord(shortcutActionSchema, z.string()).exactOptional(),
  workflows: settingsByWorkflowPatchSchema.exactOptional(),
}) satisfies z.ZodType<Partial<Settings>>;

export function parseStoredSettings(value: unknown): Settings {
  const result = readSchema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues[0].message);
  const { agents: _droppedAgentCommands, ...settings } = result.data;
  return settings;
}

export const settingsCategoryDefinitions = [
  { id: 'general', keys: ['language'] },
  { id: 'launchCommands', keys: ['launchCommands'] },
  { id: 'workflows', keys: ['workflows'] },
  appearanceSettingsCategory,
  {
    id: 'shortcuts',
    keys: ['shortcuts'],
    findConflicts(settings: Settings): FieldProblem[] {
      return findShortcutConflicts(settings.shortcuts).flatMap(conflict =>
        conflict.actions.map(action => ({
          field: `shortcuts.${action}`,
          code: 'conflict' as const,
          message: buildShortcutConflictMessage(conflict, action),
        })),
      );
    },
  },
] as const satisfies readonly {
  id: SettingsCategory;
  keys: readonly (keyof Settings)[];
  findConflicts?(settings: Settings): FieldProblem[];
}[];
export const settingsCategories: readonly SettingsCategory[] = settingsCategoryDefinitions.map(category => category.id);

export type SettingsSaveResult =
  | { ok: true; settings: Settings }
  | { ok: false; kind: 'validation'; problems: SettingsProblem[] }
  | { ok: false; kind: 'storage' | 'unavailable'; message: string };

function toSettingsCategory(key: PropertyKey): SettingsCategory {
  const category = settingsCategoryDefinitions.find(category => category.keys.some(categoryKey => categoryKey === key));
  if (!category) throw new Error(`Settings key ${String(key)} belongs to no settings category`);
  return category.id;
}

export function findSettingsConflicts(settings: Settings): SettingsProblem[] {
  return settingsCategoryDefinitions.flatMap(category =>
    'findConflicts' in category
      ? category.findConflicts(settings).map(problem => ({ ...problem, category: category.id }))
      : [],
  );
}

export function listConflictingSettingsCategories(settings: Settings): SettingsCategory[] {
  const conflicts = findSettingsConflicts(settings);
  return settingsCategories.filter(category => conflicts.some(conflict => conflict.category === category));
}

export function findSettingsProblems(settings: Settings): SettingsProblem[] {
  const problemsByField = new Map<string, SettingsProblem>();
  for (const issue of saveSchema.safeParse(settings).error?.issues ?? []) {
    const field = issue.path.filter(segment => typeof segment === 'string').join('.');
    if (!problemsByField.has(field))
      problemsByField.set(field, {
        field,
        category: toSettingsCategory(issue.path[0]),
        code: issue.code === 'custom' && issue.params?.code === 'required' ? 'required' : 'invalid',
        message: issue.message,
      });
  }
  const findCategoryIndex = (problem: SettingsProblem) => settingsCategories.indexOf(problem.category);
  return [...problemsByField.values(), ...findSettingsConflicts(settings)].sort(
    (a, b) => findCategoryIndex(a) - findCategoryIndex(b),
  );
}

export function buildSettingsPatch(draft: Settings, categories: readonly SettingsCategory[]): Partial<Settings> {
  return Object.fromEntries(
    settingsCategoryDefinitions
      .filter(category => categories.includes(category.id))
      .flatMap(category => category.keys.map(key => [key, draft[key]])),
  );
}

export function listDirtySettingsCategories(draft: Settings, saved: Settings): SettingsCategory[] {
  return settingsCategoryDefinitions
    .filter(category => category.keys.some(key => JSON.stringify(draft[key]) !== JSON.stringify(saved[key])))
    .map(category => category.id);
}
