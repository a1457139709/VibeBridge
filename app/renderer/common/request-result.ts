import { useEffect, useEffectEvent, useState } from 'react';

export function useRequestResult<Result>(
  key: string | undefined,
  request: (key: string, signal: AbortSignal) => Promise<Result>,
  recover: (error: unknown) => Result,
) {
  const startRequest = useEffectEvent(request);
  const recoverFromError = useEffectEvent(recover);
  const [latestResult, setLatestResult] = useState<{ key: string; result: Result }>();
  useEffect(() => {
    if (key === undefined) return;
    const controller = new AbortController();
    const storeResult = (produceResult: () => Result) => {
      if (!controller.signal.aborted) setLatestResult({ key, result: produceResult() });
    };
    void new Promise<Result>(resolve => resolve(startRequest(key, controller.signal))).then(
      result => storeResult(() => result),
      (error: unknown) => storeResult(() => recoverFromError(error)),
    );
    return () => controller.abort();
  }, [key]);
  return latestResult && latestResult.key === key ? latestResult.result : undefined;
}
