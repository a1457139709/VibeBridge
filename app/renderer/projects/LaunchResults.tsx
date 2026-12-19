import { useLocalization } from '../../packages/localization/renderer';
import { panelTypeDefinitions, type LaunchResult } from '../../packages/panel-types/contract';

export type ReportedLaunch = LaunchResult<{ panelId: string }>;

export function LaunchResults({ launches }: { launches: ReportedLaunch[] }) {
  const localization = useLocalization();
  const { t } = localization;
  return (
    <ul className="project-launch-results">
      {launches.map((launch, index) => (
        <li key={launch.run.panelId} className={launch.outcome === 'started' ? '' : 'error-text'}>
          {t('panelLaunchResult', {
            number: index + 1,
            panelType: panelTypeDefinitions[launch.panelType].name,
            result: formatLaunchOutcome(launch, localization),
          })}
        </li>
      ))}
    </ul>
  );
}

function formatLaunchOutcome(launch: ReportedLaunch, { t, localizeText }: ReturnType<typeof useLocalization>) {
  if (launch.outcome === 'started') return t('launchSuccess');
  if (launch.outcome === 'failed') return t('launchFailed');
  return localizeText(launch.reason);
}
