import { z } from 'zod';
import { message } from '../messages';
import {
  coexistenceSchema,
  defaultLayoutSchema,
  languageSchema,
  themeSchema,
  type Settings,
  Coexistence,
  DefaultLayout,
  Theme,
  Language,
} from '../model';
import { panelTypeDefinitions, panelTypeRecord, panelTypeSchema, type PanelType } from '../panel-types';
import { defaultWorkflowSettings, workflows, workflowsById, type Workflow, type WorkflowId } from './workflows';
import { defaultDispatchMethod, dispatchMethodSchema } from '../dispatch-method';
import {
  defaultShortcuts,
  shortcutActionSchema,
  shortcutConflicts,
  shortcutConflictMessage,
  shortcutFormatError,
  ShortcutAction,
} from './shortcuts';

export const defaultSettings = (): Settings => ({
  language: Language.en,
  theme: Theme.system,
  defaultLayout: DefaultLayout.auto,
  sidebarCoexistence: Coexistence.squeeze,
  detailCoexistence: Coexistence.overlay,
  shortcuts: defaultShortcuts(),
  launchCommands: panelTypeRecord(type => ({ command: panelTypeDefinitions[type].defaultCommand, args: [] })),
  workflows: defaultWorkflowSettings(),
});

interface FieldIssue {
  field: string;
  code: 'required' | 'invalid' | 'conflict';
  message: string;
}

const command = (type: PanelType) =>
  z
    .string({ error: message('commandInvalid', { panelType: panelTypeDefinitions[type].name }) })
    .refine(command => command.trim(), { error: message('commandRequired'), params: { code: 'required' } });
const args = z.array(z.string({ error: message('argumentsInvalid') }), { error: message('argumentsInvalid') });
const shortcut = z
  .string({ error: message('shortcutInvalid') })
  .refine(binding => !shortcutFormatError(binding), { error: message('shortcutInvalid') });

function settingsSchema(reading: boolean) {
  const defaults = defaultSettings();
  const field = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => (reading ? schema.catch(fallback) : schema);
  const object = <T extends z.ZodRawShape>(shape: T, error: string) => z.looseObject(shape, { error });
  const launchCommandSetting = (type: PanelType) =>
    field(
      object(
        { command: field(command(type), defaults.launchCommands[type].command), args: field(args, []) },
        message('commandInvalid', { panelType: panelTypeDefinitions[type].name }),
      ),
      defaults.launchCommands[type],
    );
  const shortcutSetting = (action: ShortcutAction) => field(shortcut, defaults.shortcuts[action]);
  const workflowSettings = (workflow: Workflow & { id: WorkflowId }) =>
    field(
      object(
        {
          enabled: field(z.boolean({ error: message('workflowsInvalid') }), defaults.workflows[workflow.id].enabled),
          commands: field(
            object(
              Object.fromEntries(
                workflow.commands.map(command => [
                  command.id,
                  field(
                    object(
                      {
                        method: field(
                          z.enum(dispatchMethodSchema.options, { error: message('workflowsInvalid') }),
                          defaultDispatchMethod,
                        ),
                      },
                      message('workflowsInvalid'),
                    ),
                    defaults.workflows[workflow.id].commands[command.id],
                  ),
                ]),
              ),
              message('workflowsInvalid'),
            ),
            defaults.workflows[workflow.id].commands,
          ),
        },
        message('workflowsInvalid'),
      ),
      defaults.workflows[workflow.id],
    );
  return z.looseObject(
    {
      language: field(z.enum(languageSchema.options, { error: message('languageInvalid') }), defaults.language),
      theme: field(z.enum(themeSchema.options, { error: message('themeInvalid') }), defaults.theme),
      defaultLayout: field(
        z.enum(defaultLayoutSchema.options, { error: message('layoutPreferenceInvalid') }),
        defaults.defaultLayout,
      ),
      sidebarCoexistence: field(
        z.enum(coexistenceSchema.options, { error: message('sidebarCoexistenceInvalid') }),
        defaults.sidebarCoexistence,
      ),
      detailCoexistence: field(
        z.enum(coexistenceSchema.options, { error: message('detailCoexistenceInvalid') }),
        defaults.detailCoexistence,
      ),
      launchCommands: field(
        object(panelTypeRecord(launchCommandSetting), message('settingsInvalid')),
        defaults.launchCommands,
      ),
      shortcuts: field(
        object(
          {
            previousProject: shortcutSetting(ShortcutAction.previousProject),
            nextProject: shortcutSetting(ShortcutAction.nextProject),
            previousPanel: shortcutSetting(ShortcutAction.previousPanel),
            nextPanel: shortcutSetting(ShortcutAction.nextPanel),
            maximizePanel: shortcutSetting(ShortcutAction.maximizePanel),
            expandPanel: shortcutSetting(ShortcutAction.expandPanel),
            addPanel: shortcutSetting(ShortcutAction.addPanel),
            closePanel: shortcutSetting(ShortcutAction.closePanel),
            settings: shortcutSetting(ShortcutAction.settings),
            toggleForgeSidebar: shortcutSetting(ShortcutAction.toggleForgeSidebar),
            openDispatchMenu: shortcutSetting(ShortcutAction.openDispatchMenu),
            locateDispatchedPanel: shortcutSetting(ShortcutAction.locateDispatchedPanel),
          } satisfies Record<ShortcutAction, z.ZodType>,
          message('shortcutInvalid'),
        ),
        defaults.shortcuts,
      ),
      workflows: field(
        object(
          { matt: workflowSettings(workflowsById.matt) } satisfies Record<WorkflowId, z.ZodType>,
          message('workflowsInvalid'),
        ),
        defaults.workflows,
      ),
    },
    { error: message('settingsCorrupt') },
  );
}
const readSchema = settingsSchema(true);
const saveSchema = settingsSchema(false);

export const settingsPatchSchema = z.looseObject({
  language: languageSchema.exactOptional(),
  theme: themeSchema.exactOptional(),
  defaultLayout: defaultLayoutSchema.exactOptional(),
  sidebarCoexistence: coexistenceSchema.exactOptional(),
  detailCoexistence: coexistenceSchema.exactOptional(),
  launchCommands: z
    .looseRecord(panelTypeSchema, z.looseObject({ command: z.string(), args: z.array(z.string()) }))
    .exactOptional(),
  shortcuts: z.looseRecord(shortcutActionSchema, z.string()).exactOptional(),
  workflows: z
    .looseRecord(
      z.literal(workflows.map(workflow => workflow.id)),
      z.looseObject({
        enabled: z.boolean(),
        commands: z.record(z.string(), z.looseObject({ method: dispatchMethodSchema })),
      }),
    )
    .exactOptional(),
}) satisfies z.ZodType<Partial<Settings>>;

export function readSettings(value: unknown): Settings {
  const result = readSchema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues[0].message);
  const { agents: _droppedAgentCommands, ...settings } = result.data;
  const { matt } = settings.workflows;
  const mattCommands = Object.fromEntries(
    workflowsById.matt.commands.map(({ id }) => {
      const { delivery: _droppedDelivery, ...command } = matt.commands[id];
      return [id, command];
    }),
  );
  return {
    ...settings,
    workflows: { ...settings.workflows, matt: { ...matt, commands: { ...matt.commands, ...mattCommands } } },
  };
}

export const settingsCategories = [
  { id: 'general', keys: ['language'] },
  { id: 'launchCommands', keys: ['launchCommands'] },
  { id: 'workflows', keys: ['workflows'] },
  { id: 'appearance', keys: ['theme', 'defaultLayout', 'sidebarCoexistence', 'detailCoexistence'] },
  {
    id: 'shortcuts',
    keys: ['shortcuts'],
    conflicts(settings: Settings): FieldIssue[] {
      return shortcutConflicts(settings.shortcuts).flatMap(conflict =>
        conflict.actions.map(action => ({
          field: `shortcuts.${action}`,
          code: 'conflict' as const,
          message: shortcutConflictMessage(conflict, action),
        })),
      );
    },
  },
] as const satisfies readonly {
  id: string;
  keys: readonly (keyof Settings)[];
  conflicts?(settings: Settings): FieldIssue[];
}[];

export type SettingsCategory = (typeof settingsCategories)[number]['id'];
export interface SettingsIssue extends FieldIssue {
  category: SettingsCategory;
}
export type SettingsSaveResult =
  | { ok: true; settings: Settings }
  | { ok: false; kind: 'validation'; issues: SettingsIssue[] }
  | { ok: false; kind: 'storage' | 'unavailable'; message: string };

function categoryOf(key: PropertyKey): SettingsCategory {
  const category = settingsCategories.find(category => category.keys.some(categoryKey => categoryKey === key));
  if (!category) throw new Error(`Settings key ${String(key)} belongs to no settings category`);
  return category.id;
}

export function settingsConflicts(settings: Settings): SettingsIssue[] {
  return settingsCategories.flatMap(category =>
    'conflicts' in category ? category.conflicts(settings).map(issue => ({ ...issue, category: category.id })) : [],
  );
}

export function settingsIssues(settings: Settings): SettingsIssue[] {
  const fields = new Map<string, SettingsIssue>();
  for (const issue of saveSchema.safeParse(settings).error?.issues ?? []) {
    const field = issue.path.filter(segment => typeof segment === 'string').join('.');
    if (!fields.has(field))
      fields.set(field, {
        field,
        category: categoryOf(issue.path[0]),
        code: issue.code === 'custom' && issue.params?.code === 'required' ? 'required' : 'invalid',
        message: issue.message,
      });
  }
  const order = (issue: SettingsIssue) => settingsCategories.findIndex(category => category.id === issue.category);
  return [...fields.values(), ...settingsConflicts(settings)].sort((a, b) => order(a) - order(b));
}

export function settingsPatch(draft: Settings, categories: readonly SettingsCategory[]): Partial<Settings> {
  return Object.fromEntries(
    settingsCategories
      .filter(category => categories.includes(category.id))
      .flatMap(category => category.keys.map(key => [key, draft[key]])),
  );
}

export function dirtySettingsCategories(draft: Settings, saved: Settings): SettingsCategory[] {
  return settingsCategories
    .filter(category => category.keys.some(key => JSON.stringify(draft[key]) !== JSON.stringify(saved[key])))
    .map(category => category.id);
}
