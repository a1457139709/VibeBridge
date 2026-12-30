import { z } from 'zod';

export const sidebarSchema = z.enum(['navigation', 'forgeSidebar']);
export type Sidebar = z.infer<typeof sidebarSchema>;
export const Sidebar = sidebarSchema.enum;

export interface SidebarPreferences {
  visible: boolean;
  width: number;
}
export const sidebarPreferencesSchema = z.strictObject({ visible: z.boolean(), width: z.number() });

export const sidebars = {
  navigation: { defaults: { visible: true, width: 212 }, minWidth: 168 },
  forgeSidebar: { defaults: { visible: false, width: 380 }, minWidth: 300 },
} as const satisfies Record<Sidebar, { defaults: SidebarPreferences; minWidth: number }>;
