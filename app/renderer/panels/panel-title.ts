import { agentNames, type PanelView } from '../../shared/model';
import type { localize } from '../../shared/localization/localization';

type Translate = ReturnType<typeof localize>['t'];

export const agentPanelTitle = (t: Translate, panel: PanelView) =>
  t('agentPanelTitle', { agent: agentNames[panel.agent], title: panel.run?.title ?? t('untitled') });
