import { useRef, useState } from 'react';
import { useLocalization } from '../common/Localization';
import { panelTypeIcons } from '../common/panel-type-icons';
import type { CommandCheck } from '#packages/runs/domain';
import { type LaunchCommand, panelTypes, panelTypeDefinitions, type PanelType } from '#packages/panel-types/index';
import type { Settings } from '#packages/settings/domain';
import { toErrorMessage } from '#shared/caught-error';

function LaunchCommandFields({
  type,
  value,
  changeLaunchCommand,
  commandError,
  argsError,
}: {
  commandError?: string;
  argsError?: string;
  type: PanelType;
  value: LaunchCommand;
  changeLaunchCommand(value: LaunchCommand): void;
}) {
  const { t, localizeText } = useLocalization();
  const [check, setCheck] = useState<CommandCheck>();
  const [checking, setChecking] = useState(false);
  const revision = useRef(0);
  async function checkCommand() {
    const checkRevision = ++revision.current;
    setChecking(true);
    setCheck(undefined);
    try {
      const result = await window.workbench.checkCommand(value.command);
      if (checkRevision === revision.current) setCheck(result);
    } catch (error) {
      if (checkRevision === revision.current) setCheck({ available: false, message: toErrorMessage(error) });
    } finally {
      if (checkRevision === revision.current) setChecking(false);
    }
  }
  return (
    <section className={`launch-command-settings ${type}`}>
      <div className="settings-row-heading">
        <h2>
          <span className="agent-mark">{panelTypeIcons[type]}</span>
          {panelTypeDefinitions[type].name}
        </h2>
        <button type="button" disabled={checking || !value.command.trim()} onClick={() => void checkCommand()}>
          {checking ? t('checkingCommand') : t('checkCommand')}
        </button>
      </div>
      <label htmlFor={`command-${type}`}>{t('launchCommand')}</label>
      <input
        id={`command-${type}`}
        data-settings-field={`launchCommands.${type}.command`}
        className="command-input"
        aria-invalid={!!commandError || undefined}
        aria-describedby={
          [commandError && `command-error-${type}`, check && `command-result-${type}`].filter(Boolean).join(' ') ||
          undefined
        }
        value={value.command}
        spellCheck={false}
        onChange={event => {
          revision.current++;
          setCheck(undefined);
          setChecking(false);
          changeLaunchCommand({ ...value, command: event.target.value });
        }}
      />
      <div id={`command-error-${type}`} className="error-text" role={commandError ? 'alert' : undefined}>
        {commandError}
      </div>
      <div
        id={`command-result-${type}`}
        className={`command-result ${check && !check.available ? 'error-text' : 'muted'}`}
        aria-live="polite"
      >
        {check && (check.available ? t('commandAvailable', { path: check.path }) : localizeText(check.message))}
      </div>
      <label htmlFor={`arguments-${type}`}>
        {t('launchArguments')} <span className="muted">{t('argumentsHelp')}</span>
      </label>
      <textarea
        id={`arguments-${type}`}
        data-settings-field={`launchCommands.${type}.args`}
        aria-invalid={!!argsError || undefined}
        aria-describedby={argsError ? `arguments-error-${type}` : undefined}
        className="command-input"
        rows={2}
        value={value.args.join('\n')}
        spellCheck={false}
        onChange={event =>
          changeLaunchCommand({ ...value, args: event.target.value ? event.target.value.split('\n') : [] })
        }
      />
      {argsError && (
        <p id={`arguments-error-${type}`} className="error-text" role="alert">
          {argsError}
        </p>
      )}
    </section>
  );
}

export function LaunchCommandSettings({
  launchCommands,
  launchCommandsRevision,
  formatFieldError,
  changeDraft,
  submit,
}: {
  launchCommands: Settings['launchCommands'];
  launchCommandsRevision: number;
  formatFieldError(field: string): string;
  changeDraft(patch: Partial<Settings>): void;
  submit(): void;
}) {
  const { t } = useLocalization();
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="muted">{t('launchCommandsHelp')}</p>
      {panelTypes.map(type => (
        <LaunchCommandFields
          key={`${type}-${launchCommandsRevision}`}
          type={type}
          value={launchCommands[type]}
          commandError={formatFieldError(`launchCommands.${type}.command`)}
          argsError={formatFieldError(`launchCommands.${type}.args`)}
          changeLaunchCommand={value => changeDraft({ launchCommands: { ...launchCommands, [type]: value } })}
        />
      ))}
    </form>
  );
}
