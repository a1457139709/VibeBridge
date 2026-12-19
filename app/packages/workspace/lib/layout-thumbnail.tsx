import { useState } from 'react';
import { useLocalization } from '../../localization/renderer';
import { useResizeObserver } from '../../ui/resize-observer';
import { requireValue } from '../../kit/require-value';
import { type Layout, buildLayoutBoxes } from '../../layout/contract';
import type { Panel } from './project';
import { attentionStateSchema } from '../../agent-status/contract';
import { formatPanelTitle, formatSessionTitle } from './panel-title';

const thumbnailHeight = 30;
const narrowest = 36;
const widest = 96;
const unmeasuredAspect = 16 / 10;

export function LayoutThumbnail({
  layout,
  residentPanels,
  canvas,
  selectedPanelId,
  maximizedPanelId,
  locate,
}: {
  layout: Layout;
  residentPanels: Panel[];
  canvas: HTMLElement | null;
  selectedPanelId: string | undefined;
  maximizedPanelId: string | undefined;
  locate(panelId: string): void;
}) {
  const { t } = useLocalization();
  const [aspect, setAspect] = useState(unmeasuredAspect);
  useResizeObserver(canvas, entry => {
    const { width, height } = entry.contentRect;
    if (width && height) setAspect(width / height);
  });
  const width = Math.max(narrowest, Math.min(widest, Math.round(thumbnailHeight * aspect)));
  return (
    <div
      role="group"
      aria-label={t('layoutThumbnail')}
      className="layout-thumbnail"
      style={{ width, height: thumbnailHeight }}
    >
      {[...buildLayoutBoxes(layout).panels].map(([panelId, box]) => {
        const panel = requireValue(
          residentPanels.find(item => item.id === panelId),
          'the resident panel a layout tile stands for',
        );
        const title = formatSessionTitle(t, panel);
        const attention = attentionStateSchema.options.find(state => state === panel.status);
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
            onClick={() => locate(panelId)}
          >
            {attention && (
              <span className={`thumbnail-status processing-${attention}`} role="img" aria-label={t(attention)} />
            )}
          </button>
        );
      })}
    </div>
  );
}
