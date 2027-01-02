import { z } from 'zod';
import { encodeMessage } from '#packages/localization/messages';
import { defaultLayoutSchema, DefaultLayout } from '#packages/panels/layout';
import { catchWhenReading } from '#shared/schema-fields';

export const themeSchema = z.enum(['system', 'dark', 'light']);
export type Theme = z.infer<typeof themeSchema>;
export const Theme = themeSchema.enum;
export const coexistenceSchema = z.enum(['squeeze', 'overlay']);
export type Coexistence = z.infer<typeof coexistenceSchema>;
export const Coexistence = coexistenceSchema.enum;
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
  const buildFieldSchema = <T extends z.ZodType>(schema: T, fallback: z.output<T>) =>
    catchWhenReading(reading, schema, fallback);
  return {
    theme: buildFieldSchema(z.enum(themeSchema.options, { error: encodeMessage('themeInvalid') }), defaults.theme),
    defaultLayout: buildFieldSchema(
      z.enum(defaultLayoutSchema.options, { error: encodeMessage('layoutPreferenceInvalid') }),
      defaults.defaultLayout,
    ),
    sidebarCoexistence: buildFieldSchema(
      z.enum(coexistenceSchema.options, { error: encodeMessage('sidebarCoexistenceInvalid') }),
      defaults.sidebarCoexistence,
    ),
    detailCoexistence: buildFieldSchema(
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
  keys: z.object(appearancePatchShape).keyof().options,
} as const satisfies {
  id: string;
  keys: readonly (keyof AppearanceSettings)[];
};
