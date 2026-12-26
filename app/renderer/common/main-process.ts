import { useEffect, useEffectEvent } from 'react';
import type { Snapshot, WorkbenchEvent } from '../../shared/model';

interface Connection {
  onConnected(initialSnapshot: Snapshot): void;
  onEventReceived(event: WorkbenchEvent): void;
  onFailed(error: unknown): void;
}

export function useMainProcessConnection(connection: Connection) {
  const notifyConnected = useEffectEvent(connection.onConnected);
  const notifyEventReceived = useEffectEvent(connection.onEventReceived);
  const notifyFailed = useEffectEvent(connection.onFailed);
  useEffect(() => {
    let open = true;
    let unsubscribe = () => {};
    void window.workbench
      .fetchSnapshot()
      .then(async initialSnapshot => {
        if (!open) return;
        notifyConnected(initialSnapshot);
        unsubscribe = window.workbench.subscribe(event => notifyEventReceived(event));
        await window.workbench.reportRendererReady();
      })
      .catch(error => notifyFailed(error));
    return () => {
      open = false;
      unsubscribe();
    };
  }, []);
}

export function useMainProcessEvents(listener: (event: WorkbenchEvent) => void) {
  const notifyEventReceived = useEffectEvent(listener);
  useEffect(() => window.workbench.subscribe(event => notifyEventReceived(event)), []);
}
