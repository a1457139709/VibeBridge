import { within } from '@testing-library/react';
import { selectElement } from './elements';

export const residentActions = (id: string) => within(selectElement(`.canvas [data-panel-id="${id}"] .panel-actions`));

export const inputTarget = () => selectElement('.canvas [data-input-target]').dataset.panelId;
