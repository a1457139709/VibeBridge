import type { PanelType, StatusReportingType } from '../../../shared/panel-types';
import type { StatusAdapter } from './adapter';
import { antigravityStatusAdapter } from './antigravity/status';
import { claudeStatusAdapter } from './claude/status';
import { codexStatusAdapter } from './codex/status';
import { copilotStatusAdapter } from './copilot/status';
import { openCodeStatusAdapter } from './opencode/status';
import { piStatusAdapter } from './pi/status';

const statusAdapters: Partial<Record<PanelType, StatusAdapter>> = {
  claude: claudeStatusAdapter,
  codex: codexStatusAdapter,
  pi: piStatusAdapter,
  opencode: openCodeStatusAdapter,
  copilot: copilotStatusAdapter,
  antigravity: antigravityStatusAdapter,
} satisfies Record<StatusReportingType, StatusAdapter>;

export const findStatusAdapter = (panelType: PanelType) => statusAdapters[panelType];
