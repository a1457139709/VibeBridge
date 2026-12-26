import { useRef, useState } from 'react';
import { useDocumentEvent } from './document-events';
import { Timeout } from './timer';

const showDelayMs = 400;
const gapPx = 6,
  marginPx = 8;
const findHintedElement = (target: EventTarget | null) => {
  const found = target instanceof Element ? target.closest('[data-hint]') : null;
  return found instanceof HTMLElement ? found : null;
};

function placeHint(hint: HTMLElement, anchor: HTMLElement) {
  const box = anchor.getBoundingClientRect(),
    own = hint.getBoundingClientRect();
  const below = box.bottom + gapPx + own.height <= window.innerHeight - marginPx;
  const left = Math.min(
    Math.max(marginPx, box.left + box.width / 2 - own.width / 2),
    window.innerWidth - marginPx - own.width,
  );
  hint.style.left = `${left}px`;
  hint.style.top = `${below ? box.bottom + gapPx : box.top - gapPx - own.height}px`;
}

export function HoverHints() {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [pendingHint, setPendingHint] = useState<{ element: HTMLElement; delayMs: number; request: number }>();
  const requests = useRef(0);
  const hoveredElement = useRef<HTMLElement | null>(null);
  const focusedElement = useRef<HTMLElement | null>(null);
  const scheduleHint = (element: HTMLElement, delayMs: number) =>
    setPendingHint({ element, delayMs, request: ++requests.current });
  const hideHint = () => {
    setPendingHint(undefined);
    setAnchor(focusedElement.current ?? undefined);
  };
  useDocumentEvent('pointerover', event => {
    const element = findHintedElement(event.target);
    if (element === hoveredElement.current) return;
    hoveredElement.current = element;
    if (element) {
      setAnchor(undefined);
      scheduleHint(element, showDelayMs);
    } else hideHint();
  });
  useDocumentEvent('pointerout', event => {
    if (findHintedElement(event.relatedTarget)) return;
    hoveredElement.current = null;
    hideHint();
  });
  useDocumentEvent(
    'pointerdown',
    () => {
      focusedElement.current = null;
      hideHint();
    },
    { capture: true },
  );
  useDocumentEvent('focusin', event => {
    const element = findHintedElement(event.target);
    focusedElement.current = element?.matches(':focus-visible') ? element : null;
    if (focusedElement.current) scheduleHint(focusedElement.current, 0);
    else if (!hoveredElement.current) hideHint();
  });
  useDocumentEvent('focusout', () => {
    focusedElement.current = null;
    if (!hoveredElement.current) hideHint();
  });
  return (
    <>
      {pendingHint && (
        <Timeout
          key={pendingHint.request}
          delayMs={pendingHint.delayMs}
          onTimeout={() => {
            setAnchor(pendingHint.element);
            setPendingHint(undefined);
          }}
        />
      )}
      {anchor?.isConnected && anchor.dataset.hint && (
        <div
          ref={hint => {
            if (hint) placeHint(hint, anchor);
          }}
          role="tooltip"
          className="hover-hint"
        >
          {anchor.dataset.hint}
        </div>
      )}
    </>
  );
}
