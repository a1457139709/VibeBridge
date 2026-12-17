import { z } from 'zod';
import { encodeMessage } from '../messages';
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
import { panelTypeDefinitions, buildPanelTypeRecord, panelTypeSchema, type PanelType } from '../panel-types';
import { buildDefaultSettingsByWorkflow, workflows, workflowsById, type Workflow, type WorkflowId } from './workflows';
import { defaultDispatchMethod, dispatchMethodSchema } from '../dispatch-method';
import {
  buildDefaultShortcuts,
  shortcutActionSchema,
  findShortcutConflicts,
  buildShortcutConflictMessage,
  findShortcutFormatError,
  ShortcutAction,
} from './shortcuts';

export const buildDefaultSettings = (): Settings => ({
  language: Language.en,
  theme: Theme.system,
  defaultLayout: DefaultLayout.auto,
  sidebarCoexistence: Coexistence.squeeze,
  detailCoexistence: Coexistence.overlay,
  shortcuts: buildDefaultShortcuts(),
  launchCommands: buildPanelTypeRecord(type => ({ command: panelTypeDefinitions[type].defaultCommand, args: [] })),
  workflows: buildDefaultSettingsByWorkflow(),
});

interface FieldIssue {
  field: string;
  code: 'required' | 'invalid' | 'conflict';
  message: string;
}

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

function settingsSchema(reading: boolean) {
  const defaults = buildDefaultSettings();
  const field = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => (reading ? schema.catch(fallback) : schema);
  const object = <T extends z.ZodRawShape>(shape: T, error: string) => z.looseObject(shape, { error });
  const buildLaunchCommandSchema = (type: PanelType) =>
    field(
      object(
        {
          command: field(buildCommandSchema(type), defaults.launchCommands[type].command),
          args: field(argsSchema, []),
        },
        encodeMessage('commandInvalid', { panelType: panelTypeDefinitions[type].name }),
      ),
      defaults.launchCommands[type],
    );
  const buildShortcutSettingSchema = (action: ShortcutAction) => field(shortcutSchema, defaults.shortcuts[action]);
  const buildWorkflowSettingsSchema = (workflow: Workflow & { id: WorkflowId }) =>
    field(
      object(
        {
          enabled: field(
            z.boolean({ error: encodeMessage('workflowsInvalid') }),
            defaults.workflows[workflow.id].enabled,
          ),
          commands: field(
            object(
              Object.fromEntries(
                workflow.commands.map(command => [
                  command.id,
                  field(
                    object(
                      {
                        method: field(
                          z.enum(dispatchMethodSchema.options, { error: encodeMessage('workflowsInvalid') }),
                          defaultDispatchMethod,
                        ),
                      },
                      encodeMessage('workflowsInvalid'),
                    ),
                    defaults.workflows[workflow.id].commands[command.id],
                  ),
                ]),
              ),
              encodeMessage('workflowsInvalid'),
            ),
            defaults.workflows[workflow.id].commands,
          ),
        },
        encodeMessage('workflowsInvalid'),
      ),
      defaults.workflows[workflow.id],
    );
  return z.looseObject(
    {
      language: field(z.enum(languageSchema.options, { error: encodeMessage('languageInvalid') }), defaults.language),
      theme: field(z.enum(themeSchema.options, { error: encodeMessage('themeInvalid') }), defaults.theme),
      defaultLayout: field(
        z.enum(defaultLayoutSchema.options, { error: encodeMessage('layoutPreferenceInvalid') }),
        defaults.defaultLayout,
      ),
      sidebarCoexistence: field(
        z.enum(coexistenceSchema.options, { error: encodeMessage('sidebarCoexistenceInvalid') }),
        defaults.sidebarCoexistence,
      ),
      detailCoexistence: field(
        z.enum(coexistenceSchema.options, { error: encodeMessage('detailCoexistenceInvalid') }),
        defaults.detailCoexistence,
      ),
      launchCommands: field(
        object(buildPanelTypeRecord(buildLaunchCommandSchema), encodeMessage('settingsInvalid')),
        defaults.launchCommands,
      ),
      shortcuts: field(
        object(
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
      workflows: field(
        object(
          { matt: buildWorkflowSettingsSchema(workflowsById.matt) } satisfies Record<WorkflowId, z.ZodType>,
          encodeMessage('workflowsInvalid'),
        ),
        defaults.workflows,
      ),
    },
    { error: encodeMessage('settingsCorrupt') },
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

export function parseStoredSettings(value: unknown): Settings {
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
    findConflicts(settings: Settings): FieldIssue[] {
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
  id: string;
  keys: readonly (keyof Settings)[];
  findConflicts?(settings: Settings): FieldIssue[];
}[];

export type SettingsCategory = (typeof settingsCategories)[number]['id'];
export interface SettingsIssue extends FieldIssue {
  category: SettingsCategory;
}
export type SettingsSaveResult =
  | { ok: true; settings: Settings }
  | { ok: false; kind: 'validation'; issues: SettingsIssue[] }
  | { ok: false; kind: 'storage' | 'unavailable'; message: string };

function toSettingsCategory(key: PropertyKey): SettingsCategory {
  const category = settingsCategories.find(category => category.keys.some(categoryKey => categoryKey === key));
  if (!category) throw new Error(`Settings key ${String(key)} belongs to no settings category`);
  return category.id;
}

export function findSettingsConflicts(settings: Settings): SettingsIssue[] {
  return settingsCategories.flatMap(category =>
    'findConflicts' in category
      ? category.findConflicts(settings).map(issue => ({ ...issue, category: category.id }))
      : [],
  );
}

export function findSettingsIssues(settings: Settings): SettingsIssue[] {
  const fields = new Map<string, SettingsIssue>();
  for (const issue of saveSchema.safeParse(settings).error?.issues ?? []) {
    const field = issue.path.filter(segment => typeof segment === 'string').join('.');
    if (!fields.has(field))
      fields.set(field, {
        field,
        category: toSettingsCategory(issue.path[0]),
        code: issue.code === 'custom' && issue.params?.code === 'required' ? 'required' : 'invalid',
        message: issue.message,
      });
  }
  const order = (issue: SettingsIssue) => settingsCategories.findIndex(category => category.id === issue.category);
  return [...fields.values(), ...findSettingsConflicts(settings)].sort((a, b) => order(a) - order(b));
}

export function buildSettingsPatch(draft: Settings, categories: readonly SettingsCategory[]): Partial<Settings> {
  return Object.fromEntries(
    settingsCategories
      .filter(category => categories.includes(category.id))
      .flatMap(category => category.keys.map(key => [key, draft[key]])),
  );
}

export function listDirtySettingsCategories(draft: Settings, saved: Settings): SettingsCategory[] {
  return settingsCategories
    .filter(category => category.keys.some(key => JSON.stringify(draft[key]) !== JSON.stringify(saved[key])))
    .map(category => category.id);
}
