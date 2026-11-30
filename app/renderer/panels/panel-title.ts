import { agentNames, type PanelView } from '../../shared/model';
import type { Translate } from '../../shared/localization/localization';

export const sessionTitle = (t: Translate, panel: PanelView) => panel.run?.title ?? t('untitled');

export const agentPanelTitle = (t: Translate, panel: PanelView) =>
  t('agentPanelTitle', { agent: agentNames[panel.agent], title: sessionTitle(t, panel) });
