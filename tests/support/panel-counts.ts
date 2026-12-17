import { buildPanelTypeRecord, type PanelType } from '../../app/shared/panel-types';

export const panelCounts = (assigned: Partial<Record<PanelType, number>>) =>
  buildPanelTypeRecord(type => assigned[type] ?? 0);
