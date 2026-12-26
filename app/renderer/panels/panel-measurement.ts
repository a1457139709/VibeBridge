import { measureTerminalCell } from './terminals';
import { requireClosestElement, requireElement } from '../common/required';

function measurePanel(panel: HTMLElement) {
  const header = requireElement(panel, '.panel-header');
  const title = requireElement(header, '.session-title');
  const textStyle = getComputedStyle(title),
    headerStyle = getComputedStyle(header),
    panelStyle = getComputedStyle(panel);
  const readPixelProperty = (name: string) => parseFloat(panelStyle.getPropertyValue(name));
  const sample = document.createElement('span');
  sample.style.cssText = 'position:fixed;visibility:hidden;white-space:pre';
  sample.style.font = textStyle.font;
  sample.style.letterSpacing = textStyle.letterSpacing;
  const letters = Array.from(title.textContent || 'Untitled task');
  sample.textContent = letters.slice(0, 12).join('') + (letters.length > 12 ? '…' : '');
  document.body.append(sample);
  const prefixWidth = sample.getBoundingClientRect().width;
  sample.textContent = 'Untitled task';
  const textWidth = Math.max(prefixWidth, sample.getBoundingClientRect().width);
  sample.remove();
  const borderWidth = parseFloat(panelStyle.borderLeftWidth) + parseFloat(panelStyle.borderRightWidth);
  const borderHeight = parseFloat(panelStyle.borderTopWidth) + parseFloat(panelStyle.borderBottomWidth);
  const mark = readPixelProperty('--compact-mark-size'),
    padding = readPixelProperty('--compact-padding') * 2,
    gap = readPixelProperty('--panel-title-gap');
  const status = header.querySelector<HTMLElement>('.processing-status');
  const statusWidth = status ? status.getBoundingClientRect().width + gap : 0;
  const lineHeight = parseFloat(textStyle.lineHeight);
  const headerHeight = readPixelProperty('--panel-header-height');
  const actions = requireElement(header, '.panel-actions');
  return {
    minimum: {
      width: Math.ceil(textWidth / 2 + mark + statusWidth + gap + padding + borderWidth),
      height: Math.ceil(Math.max(mark, lineHeight) + padding + borderHeight),
    },
    normalWidth:
      textWidth +
      readPixelProperty('--panel-mark-size') +
      statusWidth +
      gap +
      readPixelProperty('--panel-header-start') +
      readPixelProperty('--panel-header-end') +
      actions.scrollWidth +
      parseFloat(headerStyle.columnGap),
    headerHeight,
    borderHeight,
    rowWidth: textWidth + mark + statusWidth + gap + padding,
    rowHeight: Math.max(mark, lineHeight * 2) + padding,
    stackedHeight: mark + gap + lineHeight * 2 + padding,
  };
}

export function measurePanelMinimumSize(panel: HTMLElement) {
  return measurePanel(panel).minimum;
}

function applyCompactLayout(container: HTMLElement, runId?: string) {
  const panel = requireClosestElement(container, '.panel-frame');
  if (!panel.getClientRects().length) return;
  const cell = measureTerminalCell(runId);
  const terminalStyle = getComputedStyle(container);
  const metrics = measurePanel(panel);
  const normalHeight =
    metrics.headerHeight +
    cell.height * 2 +
    parseFloat(terminalStyle.getPropertyValue('--normal-terminal-padding')) * 2 +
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
