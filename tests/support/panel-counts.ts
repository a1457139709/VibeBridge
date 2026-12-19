import { buildPanelTypeRecord, type PanelType } from '../../app/packages/panel-types/contract';

export const panelCounts = (assigned: Partial<Record<PanelType, number>>) =>
  buildPanelTypeRecord(type => assigned[type] ?? 0);
