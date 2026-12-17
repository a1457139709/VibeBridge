import { type PanelView } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';
import type { Translate } from '../../shared/localization/localization';

export const formatSessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const formatPanelTitle = (t: Translate, panel: PanelView) =>
  t('panelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: formatSessionTitle(t, panel) });
