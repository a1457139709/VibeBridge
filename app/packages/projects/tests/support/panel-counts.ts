import { buildPanelTypeRecord, type PanelType } from '../../../panel-types/contract';

export const panelCounts = (assigned: Partial<Record<PanelType, number>>) =>
  buildPanelTypeRecord(type => assigned[type] ?? 0);
