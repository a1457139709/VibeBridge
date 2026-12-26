import { useState } from 'react';
import type { FlyIntoTrayCard } from '../panels/panel-location';
import { toErrorMessage } from '../../shared/caught-error';
import { awaitAnimationEnd, type AnimationOutcome } from '../common/animation-outcome';

export const canFly = (panel: Element | null | undefined): panel is Element =>
  !!panel && typeof panel.animate === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;

const inPlaceFrame: Keyframe = { transform: 'none', opacity: 1, transformOrigin: '0 0' };

function buildOverCardFrame(panel: Element, card: Element): Keyframe {
  const from = panel.getBoundingClientRect(),
    to = card.getBoundingClientRect();
  return {
    transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`,
    opacity: 0.35,
    transformOrigin: '0 0',
  };
}

export function growFromCard(panel: Element, card: Element) {
  panel.animate([buildOverCardFrame(panel, card), inPlaceFrame], { duration: 260, easing: 'cubic-bezier(.2,0,.2,1)' });
}

export async function flyIntoCard(panel: Element, card: Element): Promise<AnimationOutcome> {
  return awaitAnimationEnd(
    panel.animate([inPlaceFrame, buildOverCardFrame(panel, card)], {
      duration: 260,
      easing: 'cubic-bezier(.4,0,.7,1)',
      fill: 'forwards',
    }),
  );
}

const findTrayCard = (inside: Element, panelId: string) =>
  inside.closest('.workspace')?.querySelector(`[data-tray-panel-id="${CSS.escape(panelId)}"]`);

export function growExpandedPanel(slot: HTMLElement | null) {
  const panelId = slot?.dataset.panelId;
  if (!slot || !panelId) return;
  const card = findTrayCard(slot, panelId);
  if (card && canFly(slot)) growFromCard(slot, card);
}

export function useTrayFlight({
  expandedPanelId,
  canvas,
  collapse,
  report,
}: {
  expandedPanelId: string | undefined;
  canvas: HTMLElement | null;
  collapse(): void;
  report(message: string): void;
}) {
  const [landedPanelId, setLandedPanelId] = useState<string>();
  const [flyIntoTrayCard] = useState(() => {
    const flyingPanelIds = new Set<string>();
    const fly: FlyIntoTrayCard = async (canvasElement, panelId, isStillWanted) => {
      const slot = canvasElement.querySelector(`[data-panel-id="${CSS.escape(panelId)}"]`),
        card = findTrayCard(canvasElement, panelId);
      if (flyingPanelIds.has(panelId)) return 'inFlight';
      if (!card || !canFly(slot)) return 'notFlown';
      flyingPanelIds.add(panelId);
      try {
        const outcome = await flyIntoCard(slot, card);
        if (outcome === 'cancelled' || !slot.isConnected) return 'notFlown';
        if (!isStillWanted()) {
          for (const animation of slot.getAnimations()) animation.cancel();
          return 'notFlown';
        }
        setLandedPanelId(panelId);
        return 'landed';
      } finally {
        flyingPanelIds.delete(panelId);
      }
    };
    return fly;
  });
  const collapseIntoCard = () => {
    if (!expandedPanelId) return;
    if (!canvas) {
      collapse();
      return;
    }
    void flyIntoTrayCard(canvas, expandedPanelId, () => true)
      .then(flight => {
        if (flight !== 'inFlight') collapse();
      })
      .catch(error => report(toErrorMessage(error)));
  };
  return { landedPanelId, clearLandedPanel: () => setLandedPanelId(undefined), collapseIntoCard, flyIntoTrayCard };
}
