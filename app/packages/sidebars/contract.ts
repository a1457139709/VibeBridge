import { z } from 'zod';
import { encodeMessage, type MessageId } from '../localization/messages';
import { buildReply, type ClientOf, type RequestTable } from '../kit/request-table';
import { catchWhenReading } from '../kit/catch-when-reading';

export interface SidebarPreferences {
  visible: boolean;
  width: number;
}
export const sidebarPreferencesSchema = z.strictObject({ visible: z.boolean(), width: z.number() });
export const sidebarSchema = z.enum(['navigation', 'forgeSidebar']);
export type Sidebar = z.infer<typeof sidebarSchema>;
export const Sidebar = sidebarSchema.enum;
export const sidebars = {
  navigation: { defaults: { visible: true, width: 212 }, minWidth: 168, invalidMessage: 'navigationInvalid' },
  forgeSidebar: { defaults: { visible: false, width: 380 }, minWidth: 300, invalidMessage: 'forgeSidebarInvalid' },
} as const satisfies Record<Sidebar, { defaults: SidebarPreferences; minWidth: number; invalidMessage: MessageId }>;
export const coexistenceSchema = z.enum(['squeeze', 'overlay']);
export type Coexistence = z.infer<typeof coexistenceSchema>;
export const Coexistence = coexistenceSchema.enum;

export interface CoexistenceSettings {
  sidebarCoexistence: Coexistence;
  detailCoexistence: Coexistence;
}

export const buildDefaultCoexistenceSettings = (): CoexistenceSettings => ({
  sidebarCoexistence: Coexistence.squeeze,
  detailCoexistence: Coexistence.overlay,
});

export function buildCoexistenceSchemaShape(reading: boolean) {
  const defaults = buildDefaultCoexistenceSettings();
  return {
    sidebarCoexistence: catchWhenReading(
      reading,
      z.enum(coexistenceSchema.options, { error: encodeMessage('sidebarCoexistenceInvalid') }),
      defaults.sidebarCoexistence,
    ),
    detailCoexistence: catchWhenReading(
      reading,
      z.enum(coexistenceSchema.options, { error: encodeMessage('detailCoexistenceInvalid') }),
      defaults.detailCoexistence,
    ),
  } satisfies Record<keyof CoexistenceSettings, z.ZodType>;
}

export const coexistencePatchShape = {
  sidebarCoexistence: coexistenceSchema.exactOptional(),
  detailCoexistence: coexistenceSchema.exactOptional(),
} satisfies Record<keyof CoexistenceSettings, z.ZodType>;

export const sidebarsRequests = {
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: buildReply<void>() },
} satisfies RequestTable;
export type SidebarsClient = ClientOf<typeof sidebarsRequests>;
