import { useEffect, useEffectEvent } from 'react';

export function useResizeObserver(element: Element | null, onResize: (entry: ResizeObserverEntry) => void) {
  const notifyResize = useEffectEvent(onResize);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) notifyResize(entry);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
}
