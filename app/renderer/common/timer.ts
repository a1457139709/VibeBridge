import { useEffect, useEffectEvent, useRef, useState } from 'react';

export function Timeout({
  delayMs,
  paused = false,
  onTimeout,
}: {
  delayMs: number;
  paused?: boolean;
  onTimeout(): void;
}) {
  const notifyTimeout = useEffectEvent(onTimeout);
  const remainingMs = useRef<number | undefined>(delayMs);
  useEffect(() => {
    const durationMs = remainingMs.current;
    if (paused || durationMs === undefined) return;
    const started = Date.now();
    let fired = false;
    const timer = setTimeout(() => {
      fired = true;
      remainingMs.current = undefined;
      notifyTimeout();
    }, durationMs);
    return () => {
      clearTimeout(timer);
      if (!fired) remainingMs.current = Math.max(0, durationMs - (Date.now() - started));
    };
  }, [paused]);
  return null;
}

export function wait(delayMs: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delayMs);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

export function useRedrawEvery(intervalMs: number) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => redraw(count => count + 1), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
}
