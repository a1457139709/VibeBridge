import type { StatusReportingType } from '../../shared/panel-types';
import type { StatusAdapter } from './adapter';
import { claude } from './claude/status';
import { codex } from './codex/status';
import { pi } from './pi/status';

export const statusReporters = { claude, codex, pi } satisfies Record<StatusReportingType, StatusAdapter>;
