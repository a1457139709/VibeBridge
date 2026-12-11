import type { StatusReportingType } from '../../shared/panel-types';
import type { StatusAdapter } from './adapter';
import { antigravityStatusAdapter } from './antigravity/status';
import { claudeStatusAdapter } from './claude/status';
import { codexStatusAdapter } from './codex/status';
import { copilotStatusAdapter } from './copilot/status';
import { openCodeStatusAdapter } from './opencode/status';
import { piStatusAdapter } from './pi/status';

export const statusReporters = {
  claude: claudeStatusAdapter,
  codex: codexStatusAdapter,
  pi: piStatusAdapter,
  opencode: openCodeStatusAdapter,
  copilot: copilotStatusAdapter,
  antigravity: antigravityStatusAdapter,
} satisfies Record<StatusReportingType, StatusAdapter>;
