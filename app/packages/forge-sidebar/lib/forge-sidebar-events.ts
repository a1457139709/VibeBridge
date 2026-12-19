import { useEffect, useEffectEvent } from 'react';
import type { ForgeSidebarClient, ForgeSidebarEvent } from '../contract';

const forgeSidebarEventKinds: ReadonlySet<string> = new Set<ForgeSidebarEvent['kind']>([
  'forgeLists',
  'repositoryChoices',
  'forgeDetail',
]);
const isForgeSidebarEvent = (event: { kind: string }): event is ForgeSidebarEvent =>
  forgeSidebarEventKinds.has(event.kind);

export function useForgeSidebarEvents(listener: (event: ForgeSidebarEvent) => void) {
  const received = useEffectEvent(listener);
  useEffect(() => {
    const workbench: ForgeSidebarClient = window.workbench;
    return workbench.subscribe(event => {
      if (isForgeSidebarEvent(event)) received(event);
    });
  }, []);
}
