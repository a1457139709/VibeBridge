import type { PanelView } from '#packages/panels/domain';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import type { Translate } from '#packages/localization/index';

export const formatSessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const formatPanelTitle = (t: Translate, panel: PanelView) =>
  t('panelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: formatSessionTitle(t, panel) });
