import { useLocalization } from '../common/Localization';
import { type LaunchResult } from '../../shared/model';
import { panelTypeDefinitions } from '../../shared/panel-types';

export function LaunchResults({ launches }: { launches: LaunchResult[] }) {
  const { t, localizeText } = useLocalization();
  return (
    <ul className="project-launch-results">
      {launches.map((launch, index) => (
        <li key={launch.run.panelId} className={launch.outcome === 'started' ? '' : 'error-text'}>
          {t('panelLaunchResult', {
            number: index + 1,
            panelType: panelTypeDefinitions[launch.panelType].name,
            result:
              launch.outcome === 'started'
                ? t('launchSuccess')
                : launch.outcome === 'failed'
                  ? t('launchFailed')
                  : localizeText(launch.reason),
          })}
        </li>
      ))}
    </ul>
  );
}
