import type { ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { AlertIcon, InfoIcon, LightBulbIcon, ReportIcon, StopIcon } from '@primer/octicons-react';

const iconByAlertType = {
  note: <InfoIcon className="forge-alert-icon" />,
  tip: <LightBulbIcon className="forge-alert-icon" />,
  important: <ReportIcon className="forge-alert-icon" />,
  warning: <AlertIcon className="forge-alert-icon" />,
  caution: <StopIcon className="forge-alert-icon" />,
};

export const alertIconMarkup = new Map<string, string>(
  Object.entries(iconByAlertType).map(([type, icon]) => [type, markupOf(icon)]),
);

function markupOf(element: ReactElement): string {
  const container = document.createElement('div');
  const root = createRoot(container);
  flushSync(() => root.render(element));
  const markup = container.innerHTML;
  root.unmount();
  return markup;
}
