import type { PanelView } from '../../snapshot';
import { panelTypeDefinitions } from '../../packages/panel-types/contract';
import type { Translate } from '../../packages/localization/localization';

export const formatSessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const formatPanelTitle = (t: Translate, panel: PanelView) =>
  t('panelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: formatSessionTitle(t, panel) });
