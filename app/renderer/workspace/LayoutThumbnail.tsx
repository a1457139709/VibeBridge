import { useState } from 'react';
import { useLocalization } from '../common/Localization';
import { useResizeObserver } from '../common/resize-observer';
import { requireValue } from '../common/required';
import { agentNames, type Layout, type PanelView } from '../../shared/model';
import { layoutBoxes } from '../../shared/layout';
import type { ProcessingState } from '../../shared/processing-status';

const thumbnailHeight = 30;
const narrowest = 36;
const widest = 96;
const unmeasuredAspect = 16 / 10;
const attentionStates: ProcessingState[] = ['needs-input', 'done', 'error'];

export function LayoutThumbnail({
  layout,
  panels,
  canvas,
  selectedPanelId,
  maximized,
  locate,
}: {
  layout: Layout;
  panels: PanelView[];
  canvas: HTMLElement | null;
  selectedPanelId: string | undefined;
  maximized: boolean;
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
      className={`layout-thumbnail ${maximized ? 'maximized' : ''}`}
      style={{ width, height: thumbnailHeight }}
    >
      {[...layoutBoxes(layout).panels].map(([panelId, box]) => {
        const panel = requireValue(
          panels.find(item => item.id === panelId),
          'the resident panel a layout tile stands for',
        );
        const title = panel.run?.title ?? t('untitled');
        return (
          <button
            key={panelId}
            className={`thumbnail-tile ${panel.agent}`}
            aria-label={t('agentPanelTitle', { agent: agentNames[panel.agent], title })}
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
            {panel.status && attentionStates.includes(panel.status) && (
              <span className={`thumbnail-status processing-${panel.status}`} role="img" aria-label={t(panel.status)} />
            )}
          </button>
        );
      })}
    </div>
  );
}
