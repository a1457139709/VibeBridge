import { measureTerminalCell } from './terminals';
import { requireClosest, requireElement } from '../../packages/ui/required-element';

function measurePanel(panel: HTMLElement) {
  const header = requireElement(panel, '.panel-header');
  const title = requireElement(header, '.session-title');
  const textStyle = getComputedStyle(title),
    heading = getComputedStyle(header),
    style = getComputedStyle(panel);
  const pixels = (name: string) => parseFloat(style.getPropertyValue(name));
  const sample = document.createElement('span');
  sample.style.cssText = 'position:fixed;visibility:hidden;white-space:pre';
  sample.style.font = textStyle.font;
  sample.style.letterSpacing = textStyle.letterSpacing;
  const letters = Array.from(title.textContent || 'Untitled task');
  sample.textContent = letters.slice(0, 12).join('') + (letters.length > 12 ? '…' : '');
  document.body.append(sample);
  const prefix = sample.getBoundingClientRect().width;
  sample.textContent = 'Untitled task';
  const textWidth = Math.max(prefix, sample.getBoundingClientRect().width);
  sample.remove();
  const borderWidth = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
  const borderHeight = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  const mark = pixels('--compact-mark-size'),
    padding = pixels('--compact-padding') * 2,
    gap = pixels('--panel-title-gap');
  const status = header.querySelector<HTMLElement>('.processing-status');
  const statusWidth = status ? status.getBoundingClientRect().width + gap : 0;
  const line = parseFloat(textStyle.lineHeight);
  const headerHeight = pixels('--panel-header-height');
  const actions = requireElement(header, '.panel-actions');
  return {
    minimum: {
      width: Math.ceil(textWidth / 2 + mark + statusWidth + gap + padding + borderWidth),
      height: Math.ceil(Math.max(mark, line) + padding + borderHeight),
    },
    normalWidth:
      textWidth +
      pixels('--panel-mark-size') +
      statusWidth +
      gap +
      pixels('--panel-header-start') +
      pixels('--panel-header-end') +
      actions.scrollWidth +
      parseFloat(heading.columnGap),
    headerHeight,
    borderHeight,
    rowWidth: textWidth + mark + statusWidth + gap + padding,
    rowHeight: Math.max(mark, line * 2) + padding,
    stackedHeight: mark + gap + line * 2 + padding,
  };
}

export function measurePanelMinimumSize(panel: HTMLElement) {
  return measurePanel(panel).minimum;
}

function applyCompactLayout(container: HTMLElement, runId?: string) {
  const panel = requireClosest(container, '.panel-frame');
  if (!panel.getClientRects().length) return;
  const cell = measureTerminalCell(runId);
  const terminal = getComputedStyle(container);
  const metrics = measurePanel(panel);
  const normalHeight =
    metrics.headerHeight +
    cell.height * 2 +
    parseFloat(terminal.getPropertyValue('--normal-terminal-padding')) * 2 +
    metrics.borderHeight;
  const tiny = panel.clientWidth < metrics.normalWidth || panel.clientHeight < normalHeight;
  panel.dataset.tiny = String(tiny);
  if (!tiny) delete panel.dataset.compactLayout;
  else if (panel.clientHeight < metrics.rowHeight) panel.dataset.compactLayout = 'strip';
  else if (panel.clientWidth < metrics.rowWidth && panel.clientHeight >= metrics.stackedHeight)
    panel.dataset.compactLayout = 'stacked';
  else panel.dataset.compactLayout = 'row';
}

export function updateCompactLayout(panel: HTMLElement, runId?: string) {
  if (panel.closest('.dragging')) return;
  applyCompactLayout(requireElement(panel, '.terminal-container'), runId);
}
