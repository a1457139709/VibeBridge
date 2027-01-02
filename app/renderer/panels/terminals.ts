import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { listProjectPanels } from '#packages/panels/domain';
import { type Language, createLocalization } from '#packages/localization/index';
import type { ProjectView } from '#shared/project';
import type { WorkbenchEvent } from '#shared/snapshot';
import { RunState } from '#packages/runs/domain';
import { toErrorMessage } from '#shared/caught-error';
import type { AppearanceApplier } from '../appearance';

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
let reportError: (message: string) => void;
export function setTerminalLanguage(language: Language) {
  const { t } = createLocalization(language);
  Terminal.strings.promptLabel = t('terminalInput');
  Terminal.strings.tooMuchOutput = t('terminalTooMuchOutput');
  for (const screen of screens.values()) screen.terminal.textarea?.setAttribute('aria-label', t('terminalInput'));
}
export function configureTerminals(applier: AppearanceApplier, onError: (message: string) => void) {
  appearanceApplier = applier;
  reportError = onError;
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
  const viewObserver = new IntersectionObserver(entries => {
    screen.inView = entries[entries.length - 1].isIntersecting;
    if (screen.inView) requestAnimationFrame(fitInView);
  });
  const screen: Screen = {
    terminal,
    fit,
    element,
    observers: [new ResizeObserver(fitInView), viewObserver],
    inView: false,
    opened: false,
    unacknowledgedOutput: 0,
  };
  screens.set(runId, screen);
  terminal.onData(data => {
    void window.workbench.sendInput(runId, data).catch(error => {
      if (screens.get(runId) === screen) reportError(toErrorMessage(error));
    });
  });
  terminal.onResize(size => {
    void window.workbench.resizeRun(runId, size).catch(error => reportError(toErrorMessage(error)));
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
export function applyTerminalEvent(event: WorkbenchEvent) {
  if (event.kind === 'started' && event.run.state === RunState.running) ensureScreen(event.run.id);
  if (event.kind === 'output') {
    const screen = screens.get(event.runId);
    screen?.terminal.write(event.data, () => {
      if (screens.get(event.runId) !== screen) return;
      screen.unacknowledgedOutput += event.data.length;
      if (screen.unacknowledgedOutput >= 32 * 1024) {
        window.workbench.acknowledgeOutput(event.runId, screen.unacknowledgedOutput);
        screen.unacknowledgedOutput = 0;
      }
    });
  }
  if (event.kind === 'exit') disposeScreen(event.runId);
}
export function reconcileTerminals(projects: ProjectView[]) {
  const runningRunIds = new Set(
    projects.flatMap(project =>
      listProjectPanels(project).flatMap(({ run }) => (run?.state === RunState.running ? [run.id] : [])),
    ),
  );
  for (const id of runningRunIds) ensureScreen(id);
  for (const id of screens.keys()) if (!runningRunIds.has(id)) disposeScreen(id);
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
export function hasTerminalFocus() {
  return [...screens.values()].some(screen => document.activeElement === screen.terminal.textarea);
}

export function measureTerminalCell(runId?: string) {
  const screen = runId ? screens.get(runId) : undefined;
  const row = screen?.element.querySelector<HTMLElement>('.xterm-rows > div');
  const rowStyle = row && getComputedStyle(row);
  const sample = document.createElement('span');
  sample.textContent = 'W'.repeat(32);
  sample.style.cssText = 'position:fixed;visibility:hidden;white-space:pre;font-kerning:none';
  sample.style.fontFamily = rowStyle?.fontFamily || 'Menlo,Monaco,monospace';
  sample.style.fontSize = rowStyle?.fontSize || '13px';
  sample.style.fontWeight = rowStyle?.fontWeight || 'normal';
  sample.style.lineHeight = rowStyle?.lineHeight || '1.16';
  sample.style.letterSpacing = rowStyle?.letterSpacing || 'normal';
  document.body.append(sample);
  const sampleBox = sample.getBoundingClientRect();
  sample.remove();
  return { width: sampleBox.width / 32, height: sampleBox.height };
}
