import type { Run } from '../../app/packages/runs/contract';
import { requireValue } from '../../app/packages/kit/require-value';

export function firstCapture(text: string, pattern: RegExp): string {
  return requireValue(text.match(pattern), `output matching ${pattern}`)[1];
}

export function lastOf<T>(items: readonly T[]): T {
  return requireValue(items.at(-1), 'a last item');
}

export function pidOf(run: Run): number {
  return requireValue(run.pid, `a process for run ${run.id}`);
}
