import { useState } from 'react';
import { errorMessage } from '../../shared/caught-error';
import { playToEnd, type AnimationOutcome } from '../common/animation-outcome';

export const canFly = (panel: Element | null | undefined): panel is Element =>
  !!panel && typeof panel.animate === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;

const inPlace: Keyframe = { transform: 'none', opacity: 1, transformOrigin: '0 0' };

function overCard(panel: Element, card: Element): Keyframe {
  const from = panel.getBoundingClientRect(),
    to = card.getBoundingClientRect();
  return {
    transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`,
    opacity: 0.35,
    transformOrigin: '0 0',
  };
}

export function growFromCard(panel: Element, card: Element) {
  panel.animate([overCard(panel, card), inPlace], { duration: 260, easing: 'cubic-bezier(.2,0,.2,1)' });
}

export async function flyIntoCard(panel: Element, card: Element): Promise<AnimationOutcome> {
  return playToEnd(
    panel.animate([inPlace, overCard(panel, card)], {
      duration: 260,
      easing: 'cubic-bezier(.4,0,.7,1)',
      fill: 'forwards',
    }),
  );
}

const cardOf = (canvas: Element, panelId: string) =>
  canvas.closest('.workspace')?.querySelector(`[data-tray-panel-id="${CSS.escape(panelId)}"]`);

export function growExpandedPanel(slot: HTMLElement | null) {
  const panelId = slot?.dataset.panelId;
  if (!slot || !panelId) return;
  const card = cardOf(slot, panelId);
  if (card && canFly(slot)) growFromCard(slot, card);
}

export type CardLanding = 'flown' | 'unflown' | 'vanished';
export type SendIntoCard = (canvas: Element, panelId: string) => Promise<CardLanding>;

export function useTrayFlight({
  expandedPanelId,
  canvas,
  collapse,
  report,
}: {
  expandedPanelId: string | undefined;
  canvas: Element | null;
  collapse(): void;
  report(message: string): void;
}) {
  const [landedPanelId, setLandedPanelId] = useState<string>();
  const [sendIntoCard] = useState(() => {
    const flights = new Map<string, Promise<CardLanding>>();
    const send: SendIntoCard = (area, panelId) => {
      const slot = area.querySelector(`[data-panel-id="${CSS.escape(panelId)}"]`),
        card = cardOf(area, panelId);
      if (!card || !canFly(slot)) return Promise.resolve('unflown');
      const flying = flights.get(panelId);
      if (flying) return flying;
      const landing = flyIntoCard(slot, card)
        .then((): CardLanding => {
          if (!slot.isConnected) return 'vanished';
          setLandedPanelId(panelId);
          return 'flown';
        })
        .finally(() => flights.delete(panelId));
      flights.set(panelId, landing);
      return landing;
    };
    return send;
  });
  const collapseIntoCard = () => {
    if (!expandedPanelId) return;
    if (!canvas) {
      collapse();
      return;
    }
    void sendIntoCard(canvas, expandedPanelId)
      .then(landing => {
        if (landing !== 'vanished') collapse();
      })
      .catch(error => report(errorMessage(error)));
  };
  return { landedPanelId, landingEnded: () => setLandedPanelId(undefined), collapseIntoCard, sendIntoCard };
}
