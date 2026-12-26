import { useEffect, useEffectEvent } from 'react';

export function useChildListObserver(element: Element | null, onChildListChanged: () => void) {
  const notifyChildListChanged = useEffectEvent(onChildListChanged);
  useEffect(() => {
    if (!element) return;
    const observer = new MutationObserver(() => notifyChildListChanged());
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [element]);
}
