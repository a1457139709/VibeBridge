import { buildPanelTypeRecord, type PanelType } from '#packages/panel-types/index';

export const panelCounts = (assigned: Partial<Record<PanelType, number>>) =>
  buildPanelTypeRecord(type => assigned[type] ?? 0);
