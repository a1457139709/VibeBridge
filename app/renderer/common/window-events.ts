import { useEffect, useEffectEvent } from 'react';

export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  listener: (event: WindowEventMap[Type]) => void,
  { capture = false }: { capture?: boolean } = {},
) {
  const notifyListener = useEffectEvent(listener);
  useEffect(() => {
    const forwardEvent = (event: WindowEventMap[Type]) => notifyListener(event);
    window.addEventListener(type, forwardEvent, capture);
    return () => window.removeEventListener(type, forwardEvent, capture);
  }, [type, capture]);
}
