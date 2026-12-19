import { z } from 'zod';
import { encodeMessage } from '../localization/messages';
import { catchWhenReading } from '../kit/catch-when-reading';

export const themeSchema = z.enum(['system', 'dark', 'light']);
export type Theme = z.infer<typeof themeSchema>;
export const Theme = themeSchema.enum;

export interface AppearanceSettings {
  theme: Theme;
}

export const buildDefaultAppearanceSettings = (): AppearanceSettings => ({
  theme: Theme.system,
});

export const buildAppearanceSchemaShape = (reading: boolean) =>
  ({
    theme: catchWhenReading(
      reading,
      z.enum(themeSchema.options, { error: encodeMessage('themeInvalid') }),
      buildDefaultAppearanceSettings().theme,
    ),
  }) satisfies Record<keyof AppearanceSettings, z.ZodType>;

export const appearancePatchShape = {
  theme: themeSchema.exactOptional(),
} satisfies Record<keyof AppearanceSettings, z.ZodType>;
