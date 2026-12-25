import { useEffect, useEffectEvent } from 'react';

export function useDocumentEvent<Type extends keyof DocumentEventMap>(
  type: Type,
  listener: (event: DocumentEventMap[Type]) => void,
  { capture = false }: { capture?: boolean } = {},
) {
  const notifyListener = useEffectEvent(listener);
  useEffect(() => {
    const forwardEvent = (event: DocumentEventMap[Type]) => notifyListener(event);
    document.addEventListener(type, forwardEvent, capture);
    return () => document.removeEventListener(type, forwardEvent, capture);
  }, [type, capture]);
}
