import { z } from 'zod';
import { encodeMessage } from '../messages';
import {
  coexistenceSchema,
  defaultLayoutSchema,
  themeSchema,
  Coexistence,
  DefaultLayout,
  Theme,
  type Settings,
} from '../model';
import type { FieldIssue } from './settings';

export interface AppearanceSettings {
  theme: Theme;
  defaultLayout: DefaultLayout;
  sidebarCoexistence: Coexistence;
  detailCoexistence: Coexistence;
}

export const buildDefaultAppearanceSettings = (): AppearanceSettings => ({
  theme: Theme.system,
  defaultLayout: DefaultLayout.auto,
  sidebarCoexistence: Coexistence.squeeze,
  detailCoexistence: Coexistence.overlay,
});

export function buildAppearanceSchemaShape(reading: boolean) {
  const defaults = buildDefaultAppearanceSettings();
  const field = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => (reading ? schema.catch(fallback) : schema);
  return {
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
  } satisfies Record<keyof AppearanceSettings, z.ZodType>;
}

export const appearancePatchShape = {
  theme: themeSchema.exactOptional(),
  defaultLayout: defaultLayoutSchema.exactOptional(),
  sidebarCoexistence: coexistenceSchema.exactOptional(),
  detailCoexistence: coexistenceSchema.exactOptional(),
} satisfies Record<keyof AppearanceSettings, z.ZodType>;

export const appearanceSettingsCategory = {
  id: 'appearance',
  keys: ['theme', 'defaultLayout', 'sidebarCoexistence', 'detailCoexistence'],
  findConflicts: (_settings: Settings): FieldIssue[] => [],
} as const satisfies {
  id: string;
  keys: readonly (keyof AppearanceSettings)[];
  findConflicts(settings: Settings): FieldIssue[];
};
