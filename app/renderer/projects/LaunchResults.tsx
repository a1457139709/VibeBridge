import { useLocalization } from '../../packages/localization/renderer';
import { type LaunchResult } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';

export function LaunchResults({ launches }: { launches: LaunchResult[] }) {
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

function formatLaunchOutcome(launch: LaunchResult, { t, localizeText }: ReturnType<typeof useLocalization>) {
  if (launch.outcome === 'started') return t('launchSuccess');
  if (launch.outcome === 'failed') return t('launchFailed');
  return localizeText(launch.reason);
}
