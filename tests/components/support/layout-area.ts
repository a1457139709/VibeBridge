import { within } from '@testing-library/react';
import { selectElement } from './elements';

export const residentActions = (id: string) => within(selectElement(`.canvas [data-panel-id="${id}"] .panel-actions`));

export const readInputPanelId = () => selectElement('.canvas [data-input-panel]').dataset.panelId;
