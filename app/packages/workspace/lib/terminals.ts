import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { RunState } from '../../terminal/contract';
import type { RunEvent, RunsClient } from '../../runs/contract';
import { listProjectPanels, type Project } from './project';
import { createLocalization, type Language } from '../../localization/localization';
import { toErrorMessage } from '../../kit/caught-error';
import type { AppearanceApplier } from '../../appearance/renderer';

interface Screen {
  terminal: Terminal;
  fit: FitAddon;
  element: HTMLDivElement;
  observers: (ResizeObserver | IntersectionObserver)[];
  inView: boolean;
  opened: boolean;
  unacknowledgedOutput: number;
}
const screens = new Map<string, Screen>();
let appearanceApplier: AppearanceApplier;
let report: (message: string) => void;
export function setTerminalLanguage(language: Language) {
  const { t } = createLocalization(language);
  Terminal.strings.promptLabel = t('terminalInput');
  Terminal.strings.tooMuchOutput = t('terminalTooMuchOutput');
  for (const screen of screens.values()) screen.terminal.textarea?.setAttribute('aria-label', t('terminalInput'));
}
export function configureTerminals(applier: AppearanceApplier, onError: (message: string) => void) {
  appearanceApplier = applier;
  report = onError;
}
function ensureScreen(runId: string): Screen {
  const existing = screens.get(runId);
  if (existing) return existing;
  const terminal = new Terminal({
    minimumContrastRatio: 4.5,
    fontFamily: 'Menlo, Monaco, monospace',
    fontSize: 13,
    lineHeight: 1.16,
    scrollback: 5000,
    allowProposedApi: false,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  appearanceApplier.addTerminal(terminal);
  const element = document.createElement('div');
  element.className = 'terminal-screen';
  const fitInView = () => {
    if (screen.inView && element.clientWidth && element.clientHeight) fit.fit();
  };
  const view = new IntersectionObserver(entries => {
    screen.inView = entries[entries.length - 1].isIntersecting;
    if (screen.inView) requestAnimationFrame(fitInView);
  });
  const screen: Screen = {
    terminal,
    fit,
    element,
    observers: [new ResizeObserver(fitInView), view],
    inView: false,
    opened: false,
    unacknowledgedOutput: 0,
  };
  screens.set(runId, screen);
  const workbench: RunsClient = window.workbench;
  terminal.onData(data => {
    void workbench.sendInput(runId, data).catch(error => {
      if (screens.get(runId) === screen) report(toErrorMessage(error));
    });
  });
  terminal.onResize(size => {
    void workbench.resizeRun(runId, size).catch(error => report(toErrorMessage(error)));
  });
  terminal.attachCustomKeyEventHandler(event => {
    if (
      event.key === 'Enter' &&
      event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing
    ) {
      if (event.type === 'keydown') terminal.input('\x1b[13;2u');
      return false;
    }
    if (event.metaKey && event.key.toLowerCase() === 'c' && terminal.hasSelection()) return false;
    if (event.metaKey && event.key.toLowerCase() === 'v') return false;
    return true;
  });
  return screen;
}
const runEventKinds: ReadonlySet<string> = new Set<RunEvent['kind']>(['started', 'output', 'exit']);
const isRunEvent = (event: { kind: string }): event is RunEvent => runEventKinds.has(event.kind);

export function applyTerminalEvent(event: { kind: string }) {
  if (!isRunEvent(event)) return;
  if (event.kind === 'started' && event.run.state === RunState.running) ensureScreen(event.run.id);
  if (event.kind === 'output') {
    const screen = screens.get(event.runId);
    screen?.terminal.write(event.data, () => {
      if (screens.get(event.runId) !== screen) return;
      screen.unacknowledgedOutput += event.data.length;
      if (screen.unacknowledgedOutput >= 32 * 1024) {
        const workbench: RunsClient = window.workbench;
        workbench.acknowledgeOutput(event.runId, screen.unacknowledgedOutput);
        screen.unacknowledgedOutput = 0;
      }
    });
  }
  if (event.kind === 'exit') disposeScreen(event.runId);
}
export function reconcileTerminals(projects: Project[]) {
  const running = new Set(
    projects.flatMap(project =>
      listProjectPanels(project).flatMap(({ run }) => (run?.state === RunState.running ? [run.id] : [])),
    ),
  );
  for (const id of running) ensureScreen(id);
  for (const id of screens.keys()) if (!running.has(id)) disposeScreen(id);
}
function disposeScreen(runId: string) {
  const screen = screens.get(runId);
  if (!screen) return;
  for (const observer of screen.observers) observer.disconnect();
  appearanceApplier.removeTerminal(screen.terminal);
  screen.terminal.dispose();
  screen.element.remove();
  screens.delete(runId);
}
export function mountTerminal(runId: string, container: HTMLElement) {
  const screen = ensureScreen(runId);
  container.appendChild(screen.element);
  if (!screen.opened) {
    screen.terminal.open(screen.element);
    screen.opened = true;
  }
  for (const observer of screen.observers) observer.observe(screen.element);
  return () => {
    for (const observer of screen.observers) observer.disconnect();
    screen.element.remove();
  };
}
export function focusTerminal(runId?: string) {
  const screen = runId ? screens.get(runId) : undefined;
  if (
    !screen?.element.isConnected ||
    !screen.element.checkVisibility() ||
    !screen.element.clientWidth ||
    !screen.element.clientHeight
  )
    return false;
  screen.terminal.focus();
  return document.activeElement === screen.terminal.textarea;
}
export function terminalHasFocus() {
  return [...screens.values()].some(screen => document.activeElement === screen.terminal.textarea);
}

export function measureTerminalCell(runId?: string) {
  const screen = runId ? screens.get(runId) : undefined;
  const row = screen?.element.querySelector<HTMLElement>('.xterm-rows > div');
  const rendered = row && getComputedStyle(row);
  const sample = document.createElement('span');
  sample.textContent = 'W'.repeat(32);
  sample.style.cssText = 'position:fixed;visibility:hidden;white-space:pre;font-kerning:none';
  sample.style.fontFamily = rendered?.fontFamily || 'Menlo,Monaco,monospace';
  sample.style.fontSize = rendered?.fontSize || '13px';
  sample.style.fontWeight = rendered?.fontWeight || 'normal';
  sample.style.lineHeight = rendered?.lineHeight || '1.16';
  sample.style.letterSpacing = rendered?.letterSpacing || 'normal';
  document.body.append(sample);
  const measured = sample.getBoundingClientRect();
  sample.remove();
  return { width: measured.width / 32, height: measured.height };
}
