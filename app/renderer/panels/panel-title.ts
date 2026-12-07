import { type PanelView } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';
import type { Translate } from '../../shared/localization/localization';

const hasSession = (panel: PanelView) => 'reportsStatus' in panelTypeDefinitions[panel.type];

export const sessionTitle = (t: Translate, panel: PanelView) =>
  panel.run?.title ?? (hasSession(panel) ? t('untitled') : panelTypeDefinitions[panel.type].name);

export const agentPanelTitle = (t: Translate, panel: PanelView) =>
  panel.run?.title || hasSession(panel)
    ? t('agentPanelTitle', { panelType: panelTypeDefinitions[panel.type].name, title: sessionTitle(t, panel) })
    : panelTypeDefinitions[panel.type].name;
