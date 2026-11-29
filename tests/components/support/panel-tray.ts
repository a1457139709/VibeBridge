import { screen, within } from '@testing-library/react';
import { t } from './localization';

export const tray = () => screen.getByRole('region', { name: t('panelTray') });

export const expandedCards = () =>
  within(tray())
    .queryAllByRole('button')
    .filter(card => card.getAttribute('aria-pressed') === 'true')
    .map(card => card.dataset.trayPanelId);
