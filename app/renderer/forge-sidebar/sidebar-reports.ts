import { useEffect, useEffectEvent, useState } from 'react';
import { useWindowEvent } from '../common/window-events';

export function useForgeSidebarPresenceReport(projectId: string, onFailure: (error: unknown) => void) {
  const reportFailure = useEffectEvent(onFailure);
  const reportPresence = (visible: boolean, foreground: boolean) =>
    void window.workbench.reportForgeSidebarPresence({ visible, foreground, projectId }).catch(onFailure);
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
  useWindowEvent('focus', () => reportPresence(true, true));
  useWindowEvent('blur', () => reportPresence(true, false));
}

const hasSameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((number, index) => number === b[index]);

export function useShownForgeRowsReport(projectId: string, numbers: number[], onFailure: (error: unknown) => void) {
  const reportFailure = useEffectEvent(onFailure);
  const [shownNumbers, setShownNumbers] = useState(numbers);
  if (!hasSameNumbers(shownNumbers, numbers)) setShownNumbers(numbers);
  useEffect(() => {
    void window.workbench.showForgeItems(projectId, shownNumbers).catch(reportFailure);
  }, [projectId, shownNumbers]);
}

export function useRepositoryChoicesShownReport(projectId: string, onFailure: (error: unknown) => void) {
  const reportFailure = useEffectEvent(onFailure);
  useEffect(() => {
    void window.workbench.showRepositoryChoices(projectId).catch(reportFailure);
  }, [projectId]);
}
