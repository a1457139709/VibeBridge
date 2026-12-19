import type { StatusReportingType } from '../panel-types/contract';
import type { StatusAdapter } from './lib/adapter';
import { antigravityStatusAdapter } from './lib/antigravity-status';
import { claudeStatusAdapter } from './lib/claude-status';
import { codexStatusAdapter } from './lib/codex-status';
import { copilotStatusAdapter } from './lib/copilot-status';
import { openCodeStatusAdapter } from './lib/opencode-status';
import { piStatusAdapter } from './lib/pi-status';

export type { Outcome, Payload, StatusAdapter, StatusInterpreter } from './lib/adapter';

export const statusAdapters = {
  claude: claudeStatusAdapter,
  codex: codexStatusAdapter,
  pi: piStatusAdapter,
  opencode: openCodeStatusAdapter,
  copilot: copilotStatusAdapter,
  antigravity: antigravityStatusAdapter,
} satisfies Record<StatusReportingType, StatusAdapter>;
