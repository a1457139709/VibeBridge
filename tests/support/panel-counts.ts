import { panelTypeRecord, type PanelType } from '../../app/shared/panel-types';

export const panelCounts = (assigned: Partial<Record<PanelType, number>>) =>
  panelTypeRecord(type => assigned[type] ?? 0);
