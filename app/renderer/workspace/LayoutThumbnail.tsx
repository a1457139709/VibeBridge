import { useState } from 'react';
import { useLocalization } from '../common/Localization';
import { useResizeObserver } from '../common/resize-observer';
import { requireValue } from '../common/required';
import { type Layout, buildLayoutBoxes } from '#packages/panels/layout';
import type { PanelView } from '#packages/panels/domain';
import { attentionStateSchema } from '#packages/agent-status/processing-state';
import { formatPanelTitle, formatSessionTitle } from '../panels/panel-title';

const thumbnailHeightPx = 30;
const narrowestPx = 36;
const widestPx = 96;
const unmeasuredAspectRatio = 16 / 10;

export function LayoutThumbnail({
  layout,
  residentPanels,
  canvas,
  selectedPanelId,
  maximizedPanelId,
  locatePanel,
}: {
  layout: Layout;
  residentPanels: PanelView[];
  canvas: HTMLElement | null;
  selectedPanelId: string | undefined;
  maximizedPanelId: string | undefined;
  locatePanel(panelId: string): void;
}) {
  const { t } = useLocalization();
  const [aspectRatio, setAspectRatio] = useState(unmeasuredAspectRatio);
  useResizeObserver(canvas, entry => {
    const { width, height } = entry.contentRect;
    if (width && height) setAspectRatio(width / height);
  });
  const width = Math.max(narrowestPx, Math.min(widestPx, Math.round(thumbnailHeightPx * aspectRatio)));
  return (
    <div
      role="group"
      aria-label={t('layoutThumbnail')}
      className="layout-thumbnail"
      style={{ width, height: thumbnailHeightPx }}
    >
      {[...buildLayoutBoxes(layout).boxesByPanelId].map(([panelId, box]) => {
        const panel = requireValue(
          residentPanels.find(item => item.id === panelId),
          'the resident panel a layout tile stands for',
        );
        const title = formatSessionTitle(t, panel);
        const attentionState = attentionStateSchema.options.find(state => state === panel.status);
        return (
          <button
            key={panelId}
            className={`thumbnail-tile ${panel.type} ${maximizedPanelId && maximizedPanelId !== panelId ? 'hidden-behind' : ''}`}
            aria-label={formatPanelTitle(t, panel)}
            aria-current={panelId === selectedPanelId || undefined}
            data-hint={title}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
            onClick={() => locatePanel(panelId)}
          >
            {attentionState && (
              <span
                className={`thumbnail-status processing-${attentionState}`}
                role="img"
                aria-label={t(attentionState)}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
