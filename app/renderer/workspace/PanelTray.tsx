import { useLocalization } from '../common/Localization';
import { panelTypeIcons } from '../common/panel-type-icons';
import type { PanelView } from '../../shared/model';
import { agentPanelTitle, sessionTitle } from '../panels/panel-title';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { useId, type PointerEvent, type Ref } from 'react';

export function PanelTray({
  ephemeralPanels,
  expandedPanelId,
  landedPanelId,
  expand,
  collapse,
  landingEnded,
  cardPointerDown,
  ref,
}: {
  ephemeralPanels: PanelView[];
  expandedPanelId: string | undefined;
  landedPanelId: string | undefined;
  expand(panelId: string): void;
  collapse(): void;
  landingEnded?(): void;
  cardPointerDown?(event: PointerEvent<HTMLButtonElement>, panelId: string): void;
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
        const title = sessionTitle(t, panel);
        const expanded = panel.id === expandedPanelId;
        return (
          <button
            key={panel.id}
            data-tray-panel-id={panel.id}
            className={`tray-card ${panel.agent} ${panel.id === landedPanelId ? 'landed' : ''}`}
            aria-pressed={expanded}
            data-hint={agentPanelTitle(t, panel)}
            onPointerDown={event => cardPointerDown?.(event, panel.id)}
            onClick={() => (expanded ? collapse() : expand(panel.id))}
            onAnimationEnd={event => {
              if (event.target === event.currentTarget && panel.id === landedPanelId) landingEnded?.();
            }}
          >
            <span className="tray-card-symbols">
              <ProcessingStatusIcon state={panel.status} />
              <span className="agent-mark" aria-hidden="true">
                {panelTypeIcons[panel.agent]}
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
