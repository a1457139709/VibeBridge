import { encodeMessage } from '#packages/localization/messages';
import { buildPanelTypeRecord, panelTypes, type PanelType } from '#packages/panel-types/index';
import { validateProjectName } from './project-name';

export interface ProjectDraft {
  name: string;
  directory: string;
  panelCount: number;
  panelCountsByType: Record<PanelType, number>;
}
export const buildDefaultProjectDraft = (): ProjectDraft => ({
  name: '',
  directory: '',
  panelCount: 3,
  panelCountsByType: buildPanelTypeRecord(() => 0),
});

export function listAssignedPanelTypes(draft: ProjectDraft): PanelType[] {
  return panelTypes.flatMap(type => Array.from({ length: draft.panelCountsByType[type] }, () => type));
}

export function validateProjectDraft(draft: ProjectDraft): void {
  validateProjectName(draft.name);
  if (!Number.isInteger(draft.panelCount) || draft.panelCount < 1 || draft.panelCount > 10)
    throw new Error(encodeMessage('windowCountInvalid'));
  if (
    panelTypes.some(
      type =>
        !Number.isInteger(draft.panelCountsByType[type]) ||
        draft.panelCountsByType[type] < 0 ||
        draft.panelCountsByType[type] > 10,
    ) ||
    panelTypes.reduce((sum, type) => sum + draft.panelCountsByType[type], 0) !== draft.panelCount
  )
    throw new Error(encodeMessage('assignmentInvalid'));
}
