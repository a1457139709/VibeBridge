import { z } from 'zod';
import { encodeMessage, toNestedMessage } from '#packages/localization/messages';
export const shortcutActionSchema = z.enum([
  'previousProject',
  'nextProject',
  'previousPanel',
  'nextPanel',
  'maximizePanel',
  'expandPanel',
  'addPanel',
  'closePanel',
  'settings',
  'toggleForgeSidebar',
  'openDispatchMenu',
  'locateDispatchedPanel',
]);
export type ShortcutAction = z.infer<typeof shortcutActionSchema>;
export const ShortcutAction = shortcutActionSchema.enum;
export type Shortcuts = Record<ShortcutAction, string>;
export const shortcutNames: Record<ShortcutAction, string> = {
  previousProject: encodeMessage('previousProject'),
  nextProject: encodeMessage('nextProject'),
  previousPanel: encodeMessage('previousPanel'),
  nextPanel: encodeMessage('nextPanel'),
  maximizePanel: encodeMessage('maximizePanel'),
  expandPanel: encodeMessage('expandPanel'),
  addPanel: encodeMessage('addPanel'),
  closePanel: encodeMessage('closePanel'),
  settings: encodeMessage('openSettings'),
  toggleForgeSidebar: encodeMessage('toggleForgeSidebar'),
  openDispatchMenu: encodeMessage('openDispatchMenu'),
  locateDispatchedPanel: encodeMessage('locateDispatchedPanel'),
};
export const buildDefaultShortcuts = (): Shortcuts => ({
  previousProject: 'Command+Shift+[',
  nextProject: 'Command+Shift+]',
  previousPanel: 'Command+[',
  nextPanel: 'Command+]',
  maximizePanel: 'Command+Enter',
  expandPanel: 'Command+J',
  addPanel: 'Command+N',
  closePanel: 'Command+Shift+W',
  settings: 'Command+,',
  toggleForgeSidebar: 'Command+Alt+B',
  openDispatchMenu: 'Command+D',
  locateDispatchedPanel: 'Command+L',
});
const systemActionsByBinding: Record<string, string> = {
  'Command+C': encodeMessage('copy'),
  'Command+V': encodeMessage('paste'),
  'Command+X': encodeMessage('cut'),
  'Command+A': encodeMessage('selectAll'),
  'Command+Z': encodeMessage('undo'),
  'Command+Shift+Z': encodeMessage('redo'),
  'Command+Q': encodeMessage('quitWorkbench'),
  'Command+W': encodeMessage('closeWindow'),
  'Command+H': encodeMessage('hideWorkbench'),
  'Command+Alt+H': encodeMessage('hideOthers'),
  'Command+M': encodeMessage('minimize'),
  'Command+Tab': encodeMessage('switchApplications'),
  'Command+Shift+Tab': encodeMessage('switchApplications'),
  'Command+Space': encodeMessage('systemSearch'),
};
const keysByCode: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Minus: '-',
  Equal: '=',
};
const isValidKey = (key: string) =>
  /^[A-Z0-9]$/.test(key) ||
  Object.values(keysByCode).includes(key) ||
  [
    'Enter',
    'Tab',
    'Space',
    'Backspace',
    'Delete',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ].includes(key) ||
  /^F([1-9]|1[0-9]|2[0-4])$/.test(key);

export function findShortcutFormatError(binding: unknown): string | undefined {
  if (typeof binding !== 'string') return encodeMessage('shortcutInvalid');
  const parts = binding.split('+'),
    key = parts.pop() ?? '';
  const modifiers = ['Command', 'Control', 'Alt', 'Shift'].filter(modifier => parts.includes(modifier));
  if (
    !isValidKey(key) ||
    !parts.some(modifier => ['Command', 'Control', 'Alt'].includes(modifier)) ||
    [...modifiers, key].join('+') !== binding
  )
    return encodeMessage('shortcutInvalid');
}

interface ShortcutConflict {
  binding: string;
  actions: ShortcutAction[];
  systemAction?: string;
}
export function buildShortcutConflictMessage(conflict: ShortcutConflict, excludedAction?: ShortcutAction): string {
  const actions = conflict.actions
    .filter(action => action !== excludedAction)
    .map(action => toNestedMessage(shortcutNames[action]));
  if (conflict.systemAction)
    actions.push(toNestedMessage(encodeMessage('systemShortcut', { action: toNestedMessage(conflict.systemAction) })));
  return encodeMessage('shortcutConflict', { actions });
}
export function findShortcutConflicts(shortcuts: Shortcuts): ShortcutConflict[] {
  const actionsByBinding = new Map<string, ShortcutAction[]>();
  for (const action of shortcutActionSchema.options) {
    const binding = shortcuts?.[action];
    if (findShortcutFormatError(binding)) continue;
    actionsByBinding.set(binding, [...(actionsByBinding.get(binding) ?? []), action]);
  }
  return [...actionsByBinding]
    .filter(([binding, actions]) => actions.length > 1 || systemActionsByBinding[binding])
    .map(([binding, actions]) => ({ binding, actions, systemAction: systemActionsByBinding[binding] }));
}

export const hasNoShortcutModifier = (event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey'>) =>
  !(event.metaKey || event.ctrlKey || event.altKey);

export function toShortcutBinding(
  event: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'>,
): string | undefined {
  if (event.isComposing || hasNoShortcutModifier(event)) return;
  const key =
    keysByCode[event.code] ??
    (/^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.replace(/^(Key|Digit)/, '') : event.code);
  if (!isValidKey(key)) return;
  return [event.metaKey && 'Command', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+');
}

export function findShortcutAction(
  shortcuts: Shortcuts,
  event: Parameters<typeof toShortcutBinding>[0],
): ShortcutAction | undefined {
  const binding = toShortcutBinding(event);
  return shortcutActionSchema.options.find(action => shortcuts[action] === binding);
}

export function formatShortcut(binding: string): string {
  return binding
    .replace('Command+', '⌘ ')
    .replace('Control+', '⌃ ')
    .replace('Alt+', '⌥ ')
    .replace('Shift+', '⇧ ')
    .replace('Enter', '↵');
}
