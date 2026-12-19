import { useEffect, useEffectEvent, useState } from 'react';
import { useWindowEvent } from '../../packages/ui/window-events';

export function useForgeSidebarPresenceReport(projectId: string, failed: (error: unknown) => void) {
  const reportFailure = useEffectEvent(failed);
  const report = (visible: boolean, foreground: boolean) =>
    void window.workbench.reportForgeSidebarPresence({ visible, foreground, projectId }).catch(failed);
  useEffect(() => {
    const reportVisible = (visible: boolean) =>
      void window.workbench
        .reportForgeSidebarPresence({
          visible,
          foreground: document.hasFocus(),
          projectId,
        })
        .catch(reportFailure);
    reportVisible(true);
    return () => reportVisible(false);
  }, [projectId]);
  useWindowEvent('focus', () => report(true, true));
  useWindowEvent('blur', () => report(true, false));
}

const hasSameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((number, index) => number === b[index]);

export function useShownForgeRowsReport(projectId: string, numbers: number[], failed: (error: unknown) => void) {
  const reportFailure = useEffectEvent(failed);
  const [shown, setShown] = useState(numbers);
  if (!hasSameNumbers(shown, numbers)) setShown(numbers);
  useEffect(() => {
    void window.workbench.showForgeItems(projectId, shown).catch(reportFailure);
  }, [projectId, shown]);
}

export function useRepositoryChoicesShownReport(projectId: string, failed: (error: unknown) => void) {
  const reportFailure = useEffectEvent(failed);
  useEffect(() => {
    void window.workbench.showRepositoryChoices(projectId).catch(reportFailure);
  }, [projectId]);
}
