export function capturePointer(
  element: HTMLElement,
  pointerId: number,
  handlers: {
    move(event: PointerEvent): void;
    finish(commit: boolean, releaseEvent?: PointerEvent): void;
  },
): () => void {
  let active = true;
  const finish = (commit: boolean, releaseEvent?: PointerEvent) => {
    if (!active) return;
    active = false;
    element.removeEventListener('pointermove', forwardPointerMove);
    element.removeEventListener('pointerup', finishOnPointerUp);
    element.removeEventListener('pointercancel', cancelOnInterrupt);
    element.removeEventListener('lostpointercapture', cancelOnInterrupt);
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    handlers.finish(commit, releaseEvent);
  };
  const forwardPointerMove = (event: PointerEvent) => {
    if (event.pointerId === pointerId) handlers.move(event);
  };
  const finishOnPointerUp = (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish(true, event);
  };
  const cancelOnInterrupt = (event: PointerEvent) => {
    if (event.pointerId === pointerId) finish(false);
  };
  element.setPointerCapture(pointerId);
  element.addEventListener('pointermove', forwardPointerMove);
  element.addEventListener('pointerup', finishOnPointerUp);
  element.addEventListener('pointercancel', cancelOnInterrupt);
  element.addEventListener('lostpointercapture', cancelOnInterrupt);
  return () => finish(false);
}
