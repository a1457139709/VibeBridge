import type { ITheme } from '@xterm/xterm';

export interface ColorSchemeQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
}
export interface ThemedTerminal {
  options: { theme?: ITheme };
}
export type AppearanceApplier = ReturnType<typeof createAppearanceApplier>;

const darkTerminalTheme: ITheme = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  cursor: '#e6e6e6',
  cursorAccent: '#1e1e1e',
  selectionBackground: '#505050',
  selectionInactiveBackground: '#3a3a3a',
};
const lightTerminalTheme: ITheme = {
  background: '#ffffff',
  foreground: '#303030',
  cursor: '#303030',
  selectionBackground: '#b3b3b380',
};

export function createAppearanceApplier({ root, colorScheme }: { root: HTMLElement; colorScheme: ColorSchemeQuery }) {
  const terminals = new Set<ThemedTerminal>();
  let terminalTheme = lightTerminalTheme;
  const applyTheme = () => {
    const dark = colorScheme.matches;
    root.dataset.theme = dark ? 'dark' : 'light';
    terminalTheme = dark ? darkTerminalTheme : lightTerminalTheme;
    for (const terminal of terminals) terminal.options.theme = terminalTheme;
  };
  applyTheme();
  colorScheme.addEventListener('change', applyTheme);
  return {
    addTerminal(terminal: ThemedTerminal) {
      terminals.add(terminal);
      terminal.options.theme = terminalTheme;
    },
    removeTerminal(terminal: ThemedTerminal) {
      terminals.delete(terminal);
    },
  };
}
