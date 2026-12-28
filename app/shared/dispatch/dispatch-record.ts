import type { DispatchableType } from './dispatch-declarations';

export interface DispatchLocation {
  projectId: string;
  panelId: string;
}

export interface DispatchRecordView {
  issueNumber: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  sessionId?: string | undefined;
  location: DispatchLocation | null;
}

export const findLatestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);
