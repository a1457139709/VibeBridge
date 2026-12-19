import type { ProcessingState } from '../../../agent-status/contract';
import { requireValue } from '../../../kit/require-value';
import { t } from './workspace';

export const summaryEntryName = (count: number, state: ProcessingState, translate = t) =>
  translate('summaryEntry', { count, state: translate(state) });

export const nameIncluding = (text: string) => (name: string) => name.includes(text);

export function focusedElement(): Element {
  return requireValue(document.activeElement, 'a focused element');
}

export const shownTextParts = (element: Element): string[] =>
  [...element.childNodes].flatMap(node => {
    if (!(node instanceof Element)) return node.textContent ? [node.textContent] : [];
    if (node.getAttribute('aria-hidden') === 'true') return [];
    if (node.getAttribute('role') === 'img') return [node.getAttribute('aria-label') ?? ''];
    return node.children.length ? shownTextParts(node) : [node.textContent ?? ''];
  });
