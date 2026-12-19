import type { RepositoryReference } from '../../forge/contract';
import type { DispatchableType } from '../../panel-types/contract';

export interface DispatchRecord {
  projectId: string;
  repository: RepositoryReference;
  issue: number;
  dispatchedAt: string;
  panelType: DispatchableType;
  skill: string;
  text: string;
  sessionId: string;
}
