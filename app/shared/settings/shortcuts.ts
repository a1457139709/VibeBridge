import { z } from 'zod';
import { message, nestedMessage } from '../messages';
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
export type IssueShortcutAction = Extract<ShortcutAction, 'openDispatchMenu' | 'locateDispatchedPanel'>;
export type Shortcuts = Record<ShortcutAction, string>;
export const shortcutNames: Record<ShortcutAction, string> = {
  previousProject: message('previousProject'),
  nextProject: message('nextProject'),
  previousPanel: message('previousPanel'),
  nextPanel: message('nextPanel'),
  maximizePanel: message('maximizePanel'),
  expandPanel: message('expandPanel'),
  addPanel: message('addPanel'),
  closePanel: message('closePanel'),
  settings: message('openSettings'),
  toggleForgeSidebar: message('toggleForgeSidebar'),
  openDispatchMenu: message('openDispatchMenu'),
  locateDispatchedPanel: message('locateDispatchedPanel'),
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
const reserved: Record<string, string> = {
  'Command+C': message('copy'),
  'Command+V': message('paste'),
  'Command+X': message('cut'),
  'Command+A': message('selectAll'),
  'Command+Z': message('undo'),
  'Command+Shift+Z': message('redo'),
  'Command+Q': message('quitWorkbench'),
  'Command+W': message('closeWindow'),
  'Command+H': message('hideWorkbench'),
  'Command+Alt+H': message('hideOthers'),
  'Command+M': message('minimize'),
  'Command+Tab': message('switchApplications'),
  'Command+Shift+Tab': message('switchApplications'),
  'Command+Space': message('systemSearch'),
};
const codeKeys: Record<string, string> = {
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
  Object.values(codeKeys).includes(key) ||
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
  if (typeof binding !== 'string') return message('shortcutInvalid');
  const parts = binding.split('+'),
    key = parts.pop() ?? '';
  const modifiers = ['Command', 'Control', 'Alt', 'Shift'].filter(modifier => parts.includes(modifier));
  if (
    !isValidKey(key) ||
    !parts.some(modifier => ['Command', 'Control', 'Alt'].includes(modifier)) ||
    [...modifiers, key].join('+') !== binding
  )
    return message('shortcutInvalid');
}

export interface ShortcutConflict {
  binding: string;
  actions: ShortcutAction[];
  systemAction?: string;
}
export function buildShortcutConflictMessage(conflict: ShortcutConflict, excludedAction?: ShortcutAction): string {
  const actions = conflict.actions
    .filter(action => action !== excludedAction)
    .map(action => nestedMessage(shortcutNames[action]));
  if (conflict.systemAction)
    actions.push(nestedMessage(message('systemShortcut', { action: nestedMessage(conflict.systemAction) })));
  return message('shortcutConflict', { actions });
}
export function findShortcutConflicts(shortcuts: Shortcuts): ShortcutConflict[] {
  const groups = new Map<string, ShortcutAction[]>();
  for (const action of shortcutActionSchema.options) {
    const binding = shortcuts?.[action];
    if (findShortcutFormatError(binding)) continue;
    groups.set(binding, [...(groups.get(binding) ?? []), action]);
  }
  return [...groups]
    .filter(([binding, actions]) => actions.length > 1 || reserved[binding])
    .map(([binding, actions]) => ({ binding, actions, systemAction: reserved[binding] }));
}

export const hasNoShortcutModifier = (event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey'>) =>
  !(event.metaKey || event.ctrlKey || event.altKey);

export function toShortcutBinding(
  event: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing'>,
): string | undefined {
  if (event.isComposing || hasNoShortcutModifier(event)) return;
  const key =
    codeKeys[event.code] ??
    (/^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.replace(/^(Key|Digit)/, '') : event.code);
  if (!isValidKey(key)) return;
  return [event.metaKey && 'Command', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key]
    .filter(Boolean)
    .join('+');
}

export function formatShortcut(binding: string): string {
  return binding
    .replace('Command+', '⌘ ')
    .replace('Control+', '⌃ ')
    .replace('Alt+', '⌥ ')
    .replace('Shift+', '⇧ ')
    .replace('Enter', '↵');
}
