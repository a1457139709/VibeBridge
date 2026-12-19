import { useLocalization } from '../../localization/renderer';
import { panelTypeIcons } from '../../panel-types/renderer';
import type { Panel } from './project';
import { formatPanelTitle, formatSessionTitle } from './panel-title';
import { ProcessingStatusIcon } from '../../agent-status/renderer';
import { useId, type PointerEvent, type Ref } from 'react';

export function PanelTray({
  ephemeralPanels,
  expandedPanelId,
  landedPanelId,
  expand,
  collapse,
  clearLandedPanel,
  startDrag,
  ref,
}: {
  ephemeralPanels: Panel[];
  expandedPanelId: string | undefined;
  landedPanelId: string | undefined;
  expand(panelId: string): void;
  collapse(): void;
  clearLandedPanel?(): void;
  startDrag?(event: PointerEvent<HTMLButtonElement>, panelId: string): void;
  ref?: Ref<HTMLElement>;
}) {
  const { t } = useLocalization();
  const hintId = useId();
  return (
    <section
      ref={ref}
      className="panel-tray"
      aria-label={t('panelTray')}
      aria-describedby={ephemeralPanels.length ? undefined : hintId}
    >
      {ephemeralPanels.map(panel => {
        const title = formatSessionTitle(t, panel);
        const expanded = panel.id === expandedPanelId;
        return (
          <button
            key={panel.id}
            data-tray-panel-id={panel.id}
            className={`tray-card ${panel.type} ${panel.id === landedPanelId ? 'landed' : ''}`}
            aria-pressed={expanded}
            data-hint={formatPanelTitle(t, panel)}
            onPointerDown={event => startDrag?.(event, panel.id)}
            onClick={() => (expanded ? collapse() : expand(panel.id))}
            onAnimationEnd={event => {
              if (event.target === event.currentTarget && panel.id === landedPanelId) clearLandedPanel?.();
            }}
          >
            <span className="tray-card-symbols">
              <ProcessingStatusIcon state={panel.status} />
              <span className="agent-mark" aria-hidden="true">
                {panelTypeIcons[panel.type]}
              </span>
            </span>
            <span className="session-title">{title}</span>
          </button>
        );
      })}
      {!ephemeralPanels.length && (
        <span id={hintId} className="tray-hint">
          {t('trayHint')}
        </span>
      )}
    </section>
  );
}
