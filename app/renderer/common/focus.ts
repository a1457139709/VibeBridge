import { flushSync } from 'react-dom';

export function focusAfterUpdate(update: () => void, findTarget: () => HTMLElement | null | undefined) {
  flushSync(update);
  findTarget()?.focus();
}
