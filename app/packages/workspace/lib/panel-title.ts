import type { Panel } from './project';
import { panelTypeDefinitions } from '../../panel-types/contract';
import type { Translate } from '../../localization/localization';

export const formatSessionTitle = (t: Translate, panel: Panel) => panel.run?.title ?? t('untitled');

export const formatPanelTitle = (t: Translate, panel: Panel) =>
  t('panelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: formatSessionTitle(t, panel) });
