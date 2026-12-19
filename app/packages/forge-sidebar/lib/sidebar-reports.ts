import { useEffect, useEffectEvent, useState } from 'react';
import { useWindowEvent } from '../../ui/window-events';
import type { ForgeSidebarClient } from '../contract';

export function useForgeSidebarPresenceReport(projectId: string, failed: (error: unknown) => void) {
  const reportFailure = useEffectEvent(failed);
  const report = (visible: boolean, foreground: boolean) => {
    const workbench: ForgeSidebarClient = window.workbench;
    void workbench.reportForgeSidebarPresence({ visible, foreground, projectId }).catch(failed);
  };
  useEffect(() => {
    const workbench: ForgeSidebarClient = window.workbench;
    const reportVisible = (visible: boolean) =>
      void workbench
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
    const workbench: ForgeSidebarClient = window.workbench;
    void workbench.showForgeItems(projectId, shown).catch(reportFailure);
  }, [projectId, shown]);
}

export function useRepositoryChoicesShownReport(projectId: string, failed: (error: unknown) => void) {
  const reportFailure = useEffectEvent(failed);
  useEffect(() => {
    const workbench: ForgeSidebarClient = window.workbench;
    void workbench.showRepositoryChoices(projectId).catch(reportFailure);
  }, [projectId]);
}
