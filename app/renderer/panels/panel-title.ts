import { type PanelView } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';
import type { Translate } from '../../shared/localization/localization';

export const sessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const agentPanelTitle = (t: Translate, panel: PanelView) =>
  t('agentPanelTitle', { agent: panelTypeDefinitions[panel.agent].name, title: sessionTitle(t, panel) });
