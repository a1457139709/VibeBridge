import type { StatusReportingType } from '../../packages/panel-types/contract';
import type { StatusAdapter } from './adapter';
import { antigravityStatusAdapter } from './antigravity/status';
import { claudeStatusAdapter } from './claude/status';
import { codexStatusAdapter } from './codex/status';
import { copilotStatusAdapter } from './copilot/status';
import { openCodeStatusAdapter } from './opencode/status';
import { piStatusAdapter } from './pi/status';

export const statusAdapters = {
  claude: claudeStatusAdapter,
  codex: codexStatusAdapter,
  pi: piStatusAdapter,
  opencode: openCodeStatusAdapter,
  copilot: copilotStatusAdapter,
  antigravity: antigravityStatusAdapter,
} satisfies Record<StatusReportingType, StatusAdapter>;
