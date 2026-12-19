import { z } from 'zod';
import type { MessageId } from '../localization/messages';
import { buildReply, type ClientOf, type RequestTable } from '../kit/request-table';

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

export const sidebarsRequests = {
  saveSidebar: { arguments: z.tuple([sidebarSchema, sidebarPreferencesSchema]), reply: buildReply<void>() },
} satisfies RequestTable;
export type SidebarsClient = ClientOf<typeof sidebarsRequests>;
