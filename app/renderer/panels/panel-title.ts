import { type PanelView } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';
import type { Translate } from '../../shared/localization/localization';

export const sessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const agentPanelTitle = (t: Translate, panel: PanelView) =>
  t('agentPanelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: sessionTitle(t, panel) });
