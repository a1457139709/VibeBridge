import { useRef, useState } from 'react';
import { useLocalization } from '../../localization/renderer';
import { panelTypeIcons } from '../../panel-types/renderer';
import type { Settings, SettingsClient } from '../contract';
import {
  panelTypes,
  panelTypeDefinitions,
  type CommandCheck,
  type LaunchCommand,
  type PanelType,
} from '../../panel-types/contract';
import { toErrorMessage } from '../../kit/caught-error';

function LaunchCommandFields({
  type,
  value,
  change,
  error,
  argsError,
}: {
  error?: string;
  argsError?: string;
  type: PanelType;
  value: LaunchCommand;
  change(value: LaunchCommand): void;
}) {
  const { t, localizeText } = useLocalization();
  const [check, setCheck] = useState<CommandCheck>();
  const [checking, setChecking] = useState(false);
  const revision = useRef(0);
  async function checkCommand() {
    const request = ++revision.current;
    setChecking(true);
    setCheck(undefined);
    const workbench: SettingsClient = window.workbench;
    try {
      const result = await workbench.checkCommand(value.command);
      if (request === revision.current) setCheck(result);
    } catch (error) {
      if (request === revision.current) setCheck({ available: false, message: toErrorMessage(error) });
    } finally {
      if (request === revision.current) setChecking(false);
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
        aria-invalid={!!error || undefined}
        aria-describedby={
          [error && `command-error-${type}`, check && `command-result-${type}`].filter(Boolean).join(' ') || undefined
        }
        value={value.command}
        spellCheck={false}
        onChange={event => {
          revision.current++;
          setCheck(undefined);
          setChecking(false);
          change({ ...value, command: event.target.value });
        }}
      />
      <div id={`command-error-${type}`} className="error-text" role={error ? 'alert' : undefined}>
        {error}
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
        onChange={event => change({ ...value, args: event.target.value ? event.target.value.split('\n') : [] })}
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
          error={formatFieldError(`launchCommands.${type}.command`)}
          argsError={formatFieldError(`launchCommands.${type}.args`)}
          change={value => changeDraft({ launchCommands: { ...launchCommands, [type]: value } })}
        />
      ))}
    </form>
  );
}
